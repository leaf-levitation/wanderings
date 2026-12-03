// 工作区 agent 会话：v0 单会话经 server 跑通（M0 验收）。
// 模型固定 deepseek-flash（D15）；凭据走 ~/.pi 默认发现；会话默认持久（pi JSONL）。
// M2 将在此模块上长出协程调度器与素材区会话。

import {
	createAgentSession,
	ModelRuntime,
	type AgentSession,
} from "@earendil-works/pi-coding-agent";
import type { RunRecord } from "./runs.js";
import type { EventBus } from "./events.js";

export const TARGET_MODEL_ID = "deepseek-flash";

export async function resolveTargetModel(): Promise<{ provider: string; id: string }> {
	const modelRuntime = await ModelRuntime.create();
	const available = await modelRuntime.getAvailable();
	const found = available.find((m) => m.id === TARGET_MODEL_ID);
	if (found) return { provider: found.provider, id: found.id };
	throw new Error(
		`模型 ${TARGET_MODEL_ID} 不可用（D15 唯一允许模型）。可用: ${available.map((m) => `${m.provider}/${m.id}`).join(", ") || "（无）"}`,
	);
}

void resolveTargetModel; // 保留导出供诊断；实际建会话用 startWorkspaceSession 内的完整模型对象

/** pi 原生事件 → 语义事件的最小映射；未知类型压缩转发，不丢不炸。 */
export async function startWorkspaceSession(run: RunRecord, bus: EventBus): Promise<AgentSession> {
	const modelRuntime = await ModelRuntime.create();
	const available = await modelRuntime.getAvailable();
	const model = available.find((m) => m.id === TARGET_MODEL_ID);
	if (!model) {
		throw new Error(
			`模型 ${TARGET_MODEL_ID} 不可用（D15 唯一允许模型）。可用: ${available.map((m) => `${m.provider}/${m.id}`).join(", ") || "（无）"}`,
		);
	}
	const { session } = await createAgentSession({
		cwd: run.workspaceDir,
		modelRuntime,
		model,
	});

	const unsubscribe = session.subscribe((event: { type: string } & Record<string, unknown>) => {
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
				bus.emit({
					...base,
					ts: Date.now(),
					type: "tool_start",
					tool: String(event.toolName ?? "?"),
				});
				break;
			case "agent_start":
				bus.emit({ ...base, ts: Date.now(), type: "agent_start" });
				break;
			case "agent_settled":
				bus.emit({ ...base, ts: Date.now(), type: "agent_settled" });
				run.status = "awaiting_human";
				break;
			default:
				bus.emit({ ...base, ts: Date.now(), type: "pi_other", kind: event.type });
		}
	});

	run.session = session;
	run.unsubscribe = unsubscribe;
	bus.emit({ runId: run.runId, ts: Date.now(), type: "run_started", model, goal: run.goal });

	// v0：goal 即首条 prompt。M2 起 prompt 由协程调度器驱动。
	void session.prompt(run.goal).catch((err) => {
		bus.emit({ runId: run.runId, ts: Date.now(), type: "run_error", error: String(err) });
		run.status = "aborted";
	});

	return session;
}
