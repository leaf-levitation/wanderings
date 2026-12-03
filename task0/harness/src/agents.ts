// agent 会话（M2）：工作区 + 素材区两个持久会话，由协程调度器交替驱动。
// 模型固定 deepseek-flash（D15）；凭据走 ~/.pi 默认发现；会话文件自包含在 run 目录 sessions/<agent>/ 下。

import {
	createAgentSession,
	ModelRuntime,
	SessionManager,
	type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { saveRunMeta, type RunRecord } from "./runs.js";
import type { EventBus } from "./events.js";
import type { Phase, Scheduler } from "./scheduler.js";
import { getMaterialApi } from "./material-api.js";

export const TARGET_MODEL_ID = "deepseek-flash";

async function resolveModel(runtime: ModelRuntime) {
	const available = await runtime.getAvailable();
	const model = available.find((m) => m.id === TARGET_MODEL_ID);
	if (!model) {
		throw new Error(
			`模型 ${TARGET_MODEL_ID} 不可用（D15 唯一允许模型）。可用: ${available.map((m) => `${m.provider}/${m.id}`).join(", ") || "（无）"}`,
		);
	}
	return model;
}

/** pi 原生事件 → 语义事件的最小映射；未知类型压缩转发，不丢不炸。settle 时回调调度器。 */
function wireEvents(
	run: RunRecord,
	bus: EventBus,
	who: Phase,
	onSettled: (run: RunRecord, who: Phase) => void,
): () => void {
	const session = who === "ws" ? run.session : run.matSession;
	if (!session) throw new Error(`wireEvents: ${who} 会话缺失`);
	return session.subscribe((event: { type: string } & Record<string, unknown>) => {
		const base = { runId: run.runId };
		switch (event.type) {
			case "message_update": {
				const ame = event.assistantMessageEvent as { type?: string; delta?: string };
				if (ame?.type === "text_delta" && typeof ame.delta === "string") {
					bus.emit({ ...base, ts: Date.now(), type: "stream_delta", who, text: ame.delta });
				} else if (ame?.type && ame.type !== "text_delta") {
					bus.emit({ ...base, ts: Date.now(), type: "stream_progress", who, kind: ame.type });
				}
				break;
			}
			case "message_end": {
				const msg = event.message as {
					role?: string;
					content?: unknown;
					stopReason?: string;
					errorMessage?: string;
				};
				let text = "";
				if (Array.isArray(msg.content)) {
					text = msg.content
						.filter((c): c is { type: string; text?: string } => typeof c === "object" && c !== null)
						.map((c) => (c.type === "text" ? (c.text ?? "") : ""))
						.join("");
				}
				// 预算累计（M6）：input+output+cacheRead+cacheWrite，计入缓存命中
				const usage = (msg as { usage?: { input?: number; output?: number; cacheRead?: number; cacheWrite?: number } }).usage;
				if (usage) {
					run.tokensUsed =
						(run.tokensUsed ?? 0) + (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
				}
				bus.emit({
					...base,
					ts: Date.now(),
					type: "message_end",
					who,
					role: msg.role,
					stopReason: msg.stopReason,
					errorMessage: msg.errorMessage,
					textPreview: text.slice(0, 2000),
					tokensUsed: run.tokensUsed,
				});
				maybeBudgetAbort(run, bus, session);
				break;
			}
			case "tool_execution_start": {
				const tool = String(event.toolName ?? "?");
				bus.emit({ ...base, ts: Date.now(), type: "tool_start", who, tool });
				// 领地观测（M5）：记录触及领地之外的调用，供 M6 分析是否需要升级为机械拦截
				if (tool === "bash") {
					const args = (event.args ?? {}) as { command?: string };
					const cmd = String(args.command ?? "");
					const territory = who === "ws" ? run.workspaceDir : run.materialsDir;
					const touched = detectOutOfTerritory(cmd, territory, run.dir);
					if (touched) {
						bus.emit({ ...base, ts: Date.now(), type: "territory_touch", who, hint: touched });
					}
				}
				break;
			}
			case "agent_start":
				bus.emit({ ...base, ts: Date.now(), type: "agent_start", who });
				run.status = "running";
				saveRunMeta(run);
				break;
			case "agent_settled":
				bus.emit({ ...base, ts: Date.now(), type: "agent_settled", who });
				run.status = "awaiting_human";
				saveRunMeta(run);
				void Promise.resolve(onSettled(run, who)).catch((err) => {
					bus.emit({ runId: run.runId, ts: Date.now(), type: "run_error", error: `调度器错误: ${String(err)}` });
				});
				break;
			default:
				bus.emit({ ...base, ts: Date.now(), type: "pi_other", who, kind: event.type });
			}
	});
}

/** 粗粒度领地越界检测：bash 命令中出现绝对路径且不在本 agent 领地/run 目录内。 */
function detectOutOfTerritory(cmd: string, territory: string, runDir: string): string | null {
	const m = cmd.match(/[A-Za-z]:[/][^ \"`;|)]*/g);
	if (!m) return null;
	const norm = (p: string) => p.split("\\").join("/").toLowerCase();
	const t = norm(territory);
	const r = norm(runDir);
	const tmp = norm("C:/Users/31360/AppData/Local/Temp");
	for (const raw of m) {
		const p = norm(raw);
		if (p.startsWith(t) || p.startsWith(r) || p.startsWith("/tmp") || p.startsWith(tmp)) continue;
		return raw.slice(0, 80);
	}
	return null;
}

/** 预算超限即时中止：token 超限或时间超限（计时器亦走同一函数）。 */
function maybeBudgetAbort(run: RunRecord, bus: EventBus, session: AgentSession): void {
	const b = run.budget;
	if (!b || run.budgetExhausted) return;
	const overTokens = (run.tokensUsed ?? 0) > b.maxTokens;
	const overTime = Date.now() - run.startedAt > b.maxMinutes * 60_000;
	if (!overTokens && !overTime) return;
	run.budgetExhausted = true;
	saveRunMeta(run);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "budget_exhausted",
		reason: overTokens ? "tokens" : "time",
		tokensUsed: run.tokensUsed ?? 0,
	});
	void session.abort().catch(() => {});
	const other = run.session === session ? run.matSession : run.session;
	if (other?.isStreaming) void other.abort().catch(() => {});
}

async function buildSession(cwd: string, sessionManager: SessionManager, customTools: unknown[]) {
	const modelRuntime = await ModelRuntime.create();
	const model = await resolveModel(modelRuntime);
	const { session } = await createAgentSession({
		cwd,
		modelRuntime,
		model,
		sessionManager,
		customTools: customTools as never,
	});
	return session;
}

/** 新建工作区会话：goal 即首条 prompt；挂 yield_to_materials 工具。 */
export async function startWorkspaceSession(
	run: RunRecord,
	bus: EventBus,
	scheduler: Scheduler,
): Promise<AgentSession> {
	const sessionManager = SessionManager.create(run.workspaceDir, run.sessionsWsDir);
	const wsTools = [scheduler.yieldTool(run), getMaterialApi(run, bus).gatewayTool(), scheduler.requestCompletionTool(run)];
	const session = await buildSession(run.workspaceDir, sessionManager, wsTools);
	run.session = session;
	run.unsubscribeWs = wireEvents(run, bus, "ws", (r, w) => scheduler.onSettled(r, w, getSessionOf(r)));
	const phaseNow: Phase = run.phase = "ws";
	saveRunMeta(run);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "run_started",
		phase: phaseNow,
		model: { provider: session.model?.provider, id: session.model?.id },
		goal: run.goal,
		question: run.question ?? null,
		promptVersion: run.promptVersion ?? null,
		sessionFile: session.sessionFile,
	});

	run.budgetTimer = setTimeout(() => {
		if (!run.budgetExhausted) maybeBudgetAbort(run, bus, session);
	}, (run.budget?.maxMinutes ?? 20) * 60_000);
	void session.prompt(run.goal).catch((err) => {
		bus.emit({ runId: run.runId, ts: Date.now(), type: "run_error", error: String(err) });
		run.status = "aborted";
		saveRunMeta(run);
	});
	return session;
}

export function getSessionOf(run: RunRecord) {
	return (who: Phase) => (who === "ws" ? run.session : run.matSession);
}

/** 新建/复用素材区会话：挂 yield_back_to_workspace 工具；cwd=materials。 */
export async function buildMaterialSession(
	run: RunRecord,
	bus: EventBus,
	scheduler: Scheduler,
): Promise<AgentSession> {
	if (run.matSession) return run.matSession;
	const sessionManager = SessionManager.create(run.materialsDir, run.sessionsMatDir);
	const session = await buildSession(run.materialsDir, sessionManager, [scheduler.yieldBackTool(run)]);
	run.matSession = session;
	run.unsubscribeMat = wireEvents(run, bus, "mat", (r, w) => scheduler.onSettled(r, w, getSessionOf(r)));
	saveRunMeta(run);
	return session;
}

/** 恢复工作区会话（server 重启后）。不自动发 prompt；如需续跑由调用方驱动。 */
export async function resumeWorkspaceSession(run: RunRecord, bus: EventBus, scheduler: Scheduler): Promise<AgentSession> {
	if (run.session) return run.session;
	const sessionManager = SessionManager.continueRecent(run.workspaceDir, run.sessionsWsDir);
	const wsTools = [scheduler.yieldTool(run), getMaterialApi(run, bus).gatewayTool(), scheduler.requestCompletionTool(run)];
	const session = await buildSession(run.workspaceDir, sessionManager, wsTools);
	run.session = session;
	run.unsubscribeWs = wireEvents(run, bus, "ws", (r, w) => scheduler.onSettled(r, w, getSessionOf(r)));
	saveRunMeta(run);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "run_resumed",
		who: "ws",
		sessionFile: session.sessionFile,
		messageCount: session.messages.length,
	});
	return session;
}

/** 恢复素材区会话。 */
export async function resumeMaterialSession(run: RunRecord, bus: EventBus, scheduler: Scheduler): Promise<AgentSession> {
	if (run.matSession) return run.matSession;
	const sessionManager = SessionManager.continueRecent(run.materialsDir, run.sessionsMatDir);
	const session = await buildSession(run.materialsDir, sessionManager, [scheduler.yieldBackTool(run)]);
	run.matSession = session;
	run.unsubscribeMat = wireEvents(run, bus, "mat", (r, w) => scheduler.onSettled(r, w, getSessionOf(r)));
	saveRunMeta(run);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "run_resumed",
		who: "mat",
		sessionFile: session.sessionFile,
		messageCount: session.messages.length,
	});
	return session;
}

/** 人工追问（发给当前阶段对应的 agent，或显式指定 who）。 */
export async function humanNudge(
	run: RunRecord,
	bus: EventBus,
	text: string,
	who?: Phase,
): Promise<unknown> {
	const target = who === "mat" ? run.matSession : who === "ws" ? run.session : run.phase === "mat" ? run.matSession : run.session;
	if (!target) throw new Error("目标会话未挂接（先 resume）");
	if (target.isStreaming) {
		const r = await target.followUp(text);
		bus.emit({ runId: run.runId, ts: Date.now(), type: "human_nudge", who, queued: true, mode: "followUp", text });
		return r;
	}
	const r = await target.prompt(text);
	bus.emit({ runId: run.runId, ts: Date.now(), type: "human_nudge", who, queued: false, mode: "prompt", text });
	return r;
}
