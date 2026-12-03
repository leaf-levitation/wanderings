// 工作区 agent 会话（M1）：创建 + 恢复 + 人工追问（followUp/steer）。
// 模型固定 deepseek-flash（D15）；凭据走 ~/.pi 默认发现；会话文件自包含在 run 目录 sessions/ 下。
// M2 将在此模块上长出协程调度器与素材区会话。

import {
	createAgentSession,
	ModelRuntime,
	SessionManager,
	type AgentSession,
} from "@earendil-works/pi-coding-agent";
import { saveRunMeta, type RunRecord } from "./runs.js";
import type { EventBus } from "./events.js";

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

/** pi 原生事件 → 语义事件的最小映射；未知类型压缩转发，不丢不炸。 */
function wireEvents(session: AgentSession, run: RunRecord, bus: EventBus): () => void {
	return session.subscribe((event: { type: string } & Record<string, unknown>) => {
		const base = { runId: run.runId };
		switch (event.type) {
			case "message_update": {
				const ame = event.assistantMessageEvent as { type?: string; delta?: string };
				if (ame?.type === "text_delta" && typeof ame.delta === "string") {
					bus.emit({ ...base, ts: Date.now(), type: "stream_delta", text: ame.delta });
				} else if (ame?.type && ame.type !== "text_delta") {
					bus.emit({ ...base, ts: Date.now(), type: "stream_progress", kind: ame.type });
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
				bus.emit({
					...base,
					ts: Date.now(),
					type: "message_end",
					role: msg.role,
					stopReason: msg.stopReason,
					errorMessage: msg.errorMessage,
					textPreview: text.slice(0, 2000),
				});
				break;
			}
			case "tool_execution_start":
				bus.emit({ ...base, ts: Date.now(), type: "tool_start", tool: String(event.toolName ?? "?") });
				break;
			case "agent_start":
				bus.emit({ ...base, ts: Date.now(), type: "agent_start" });
				run.status = "running";
				saveRunMeta(run);
				break;
			case "agent_settled":
				bus.emit({ ...base, ts: Date.now(), type: "agent_settled" });
				run.status = "awaiting_human";
				saveRunMeta(run);
				break;
			default:
				bus.emit({ ...base, ts: Date.now(), type: "pi_other", kind: event.type });
		}
	});
}

async function buildSession(run: RunRecord, sessionManager: SessionManager) {
	const modelRuntime = await ModelRuntime.create();
	const model = await resolveModel(modelRuntime);
	const { session } = await createAgentSession({
		cwd: run.workspaceDir,
		modelRuntime,
		model,
		sessionManager,
	});
	return session;
}

/** 新建 run 的会话：goal 即首条 prompt（M2 起由协程调度器驱动）。 */
export async function startWorkspaceSession(run: RunRecord, bus: EventBus): Promise<AgentSession> {
	const sessionManager = SessionManager.create(run.workspaceDir, run.sessionsDir);
	const session = await buildSession(run, sessionManager);
	run.session = session;
	run.unsubscribe = wireEvents(session, run, bus);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "run_started",
		model: { provider: session.model?.provider, id: session.model?.id },
		goal: run.goal,
		sessionFile: session.sessionFile,
	});
	saveRunMeta(run);

	void session.prompt(run.goal).catch((err) => {
		bus.emit({ runId: run.runId, ts: Date.now(), type: "run_error", error: String(err) });
		run.status = "aborted";
		saveRunMeta(run);
	});
	return session;
}

/** 恢复既有会话（server 重启 / 进程死亡后）。不自动发 prompt；由人决定下一步。 */
export async function resumeWorkspaceSession(run: RunRecord, bus: EventBus): Promise<AgentSession> {
	if (run.session) return run.session;
	const sessionManager = SessionManager.continueRecent(run.workspaceDir, run.sessionsDir);
	const session = await buildSession(run, sessionManager);
	run.session = session;
	run.unsubscribe = wireEvents(session, run, bus);
	run.status = "awaiting_human";
	saveRunMeta(run);
	bus.emit({
		runId: run.runId,
		ts: Date.now(),
		type: "run_resumed",
		sessionFile: session.sessionFile,
		messageCount: session.messages.length,
	});
	return session;
}

/** 人工追问：运行中排队（followUp），空闲则直接作为新 prompt 进入。 */
export async function humanNudge(run: RunRecord, bus: EventBus, text: string): Promise<unknown> {
	const session = run.session;
	if (!session) throw new Error("run 尚未挂接会话（先 resume/start）");
	if (session.isStreaming) {
		const r = await session.followUp(text);
		bus.emit({ runId: run.runId, ts: Date.now(), type: "human_nudge", queued: true, mode: "followUp", text });
		return r;
	}
	const r = await session.prompt(text);
	bus.emit({ runId: run.runId, ts: Date.now(), type: "human_nudge", queued: false, mode: "prompt", text });
	return r;
}
