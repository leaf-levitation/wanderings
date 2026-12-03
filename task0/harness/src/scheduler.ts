// 协程调度器（M2）：工作区(ws)与素材区(mat)交替运行，绝不同时。
// 让位机制：pi 工具结果的 terminate:true 使 agent 循环在工具批次后机械停止（不靠提示词自觉）。
// 交接：结构化文档 handoff/ws→mat.md 与 handoff/mat→ws.md（D13）。

import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "typebox";
import { defineTool, type AgentSession } from "@earendil-works/pi-coding-agent";
import type { EventBus } from "./events.js";
import { saveRunMeta, type RunRecord } from "./runs.js";
import { buildMaterialSession } from "./agents.js";

export type Phase = "ws" | "mat";

interface YieldParams {
	blocker_note: string;
	request?: string;
}

interface YieldBackParams {
	response: string;
	materials_offered?: string[];
}

function now(): string {
	return new Date().toISOString();
}

function listWsFiles(run: RunRecord): string {
	const walk = (dir: string, prefix: string): string[] => {
		if (!existsSync(dir)) return [];
		const out: string[] = [];
		for (const name of readdirSafe(dir)) {
			const rel = prefix ? `${prefix}/${name}` : name;
			const full = join(dir, name);
			if (existsSync(full) && statIsDir(full)) out.push(...walk(full, rel));
			else out.push(rel);
		}
		return out;
	};
	return walk(run.workspaceDir, "").join("\n") || "（空）";
}

import { readdirSync, statSync } from "node:fs";
function readdirSafe(dir: string): string[] {
	try {
		return readdirSync(dir).filter((n) => n !== ".pi");
	} catch {
		return [];
	}
}
function statIsDir(p: string): boolean {
	try {
		return statSync(p).isDirectory();
	} catch {
		return false;
	}
}

export class Scheduler {
	constructor(private bus: EventBus) {}

	/** 工作区的让位工具（M2 v0：卡点自述必填——探索必须有靶子，D13）。 */
	yieldTool(run: RunRecord) {
		const scheduler = this;
		return defineTool({
			name: "yield_to_materials",
			label: "让位给素材区",
			description:
				"把执行权让给素材区 agent。当你遇到卡点、需要新素材、目标需要依据素材修正、或认为当前方向与素材之间存在矛盾时调用。" +
				"blocker_note 必填：向素材区说明你卡在哪里、为什么需要它的介入（探索必须有靶子）。" +
				"调用后你会立即挂起，素材区将处理你的卡点并把结果经交接文档传回；期间你不会收到任何新输入。",
			parameters: Type.Object({
				blocker_note: Type.String({ description: "卡点自述：卡在哪里、为什么需要素材区介入" }),
				request: Type.String({ description: "对素材区的具体请求（可选）" }),
			}),
			async execute(_id, params: YieldParams, _signal, _onUpdate, _ctx) {
				const handoffDir = join(run.dir, "handoff");
				mkdirSync(handoffDir, { recursive: true });
				const goalText = existsSync(join(run.workspaceDir, "goal.md"))
					? readFileSync(join(run.workspaceDir, "goal.md"), "utf8")
					: run.goal;
				const doc = [
					"# 交接：工作区 → 素材区",
					`- 时间：${now()}`,
					"",
					"## 当前目标（goal.md 快照）",
					goalText.trim(),
					"",
					"## 卡点自述",
					params.blocker_note.trim(),
					"",
					"## 具体请求",
					params.request?.trim() || "（无，由素材区自行判断）",
					"",
					"## 工作区文件清单",
					listWsFiles(run),
					"",
				].join("\n");
				writeFileSync(join(handoffDir, "ws-to-mat.md"), doc, "utf8");
				run.phase = "mat";
				run.pendingYield = { blocker_note: params.blocker_note, request: params.request };
				saveRunMeta(run);
				scheduler.bus.emit({
					runId: run.runId,
					ts: Date.now(),
					type: "yield_requested",
					who: "ws",
					blocker_note: params.blocker_note,
					request: params.request,
				});
				return {
					content: [
						{
							type: "text" as const,
							text:
								"YIELD_ACCEPTED：交接文档已写入 handoff/ws-to-mat.md，你已挂起。" +
								"素材区正在处理你的卡点；它完成后你会以新输入的形式收到回应。现在停止一切工作，不要输出任何更多内容。",
						},
					],
					details: { yielded: true },
					terminate: true,
				};
			},
		});
	}

	/** 素材区的还位工具。 */
	yieldBackTool(run: RunRecord) {
		const scheduler = this;
		return defineTool({
			name: "yield_back_to_workspace",
			label: "还位给工作区",
			description:
				"结束本次素材区值班，把执行权还给工作区 agent。response 必填：向工作区说明你做了什么、给了什么、建议它接下来怎么做。" +
				"调用前先把要给它的材料写入 materials/selected/（或其它 materials/ 下的路径），并在 response 中说明路径。",
			parameters: Type.Object({
				response: Type.String({ description: "对本次交接请求的回应摘要" }),
				materials_offered: Type.Array(Type.String(), { description: "提供给工作区的材料路径列表（可选）" }),
			}),
			async execute(_id, params: YieldBackParams, _signal, _onUpdate, _ctx) {
				const handoffDir = join(run.dir, "handoff");
				mkdirSync(handoffDir, { recursive: true });
				const doc = [
					"# 交接：素材区 → 工作区",
					`- 时间：${now()}`,
					"",
					"## 回应",
					params.response.trim(),
					"",
					"## 提供的材料",
					(params.materials_offered ?? []).join("\n") || "（无）",
					"",
				].join("\n");
				writeFileSync(join(handoffDir, "mat-to-ws.md"), doc, "utf8");
				run.pendingYield = undefined;
				run.pendingYieldBack = true;
				saveRunMeta(run);
				scheduler.bus.emit({
					runId: run.runId,
					ts: Date.now(),
					type: "yield_requested",
					who: "mat",
					response: params.response,
				});
				return {
					content: [
						{
							type: "text" as const,
							text: "YIELD_BACK_ACCEPTED：交接文档已写入 handoff/mat-to-ws.md。现在停止一切工作。",
						},
					],
					details: { yieldedBack: true },
					terminate: true,
				};
			},
		});
	}

	/** agent_settled 后的状态转移：ws 挂起 → 唤醒素材区；素材区还位 → 唤醒工作区。 */
	async onSettled(run: RunRecord, who: Phase, getSession: (who: Phase) => AgentSession | undefined): Promise<void> {
		if (who === "ws" && (run.pendingJudgment || run.pendingYield)) {
			await this.startMaterialPhase(run, getSession("ws")!);
		} else if (who === "mat" && run.pendingYieldBack) {
			run.pendingYieldBack = false;
			const wasJudgment = !!run.pendingJudgment;
			run.pendingJudgment = undefined;
			run.phase = "ws";
			saveRunMeta(run);
			const handoffFile = join(run.dir, "handoff", "mat-to-ws.md");
			const response = existsSync(handoffFile) ? readFileSync(handoffFile, "utf8") : "（素材区未留下交接文档）";
			const wsSession = getSession("ws");
			if (!wsSession) {
				this.bus.emit({ runId: run.runId, ts: Date.now(), type: "run_error", error: "工作区会话缺失，无法还位" });
				return;
			}
			this.bus.emit({ runId: run.runId, ts: Date.now(), type: "phase_change", from: "mat", to: "ws" });
			if (wasJudgment) {
				this.bus.emit({ runId: run.runId, ts: Date.now(), type: "judgment_resolved", action: "见 handoff/mat-to-ws.md" });
			}
			const msg = wasJudgment
				? `你提交的判断性 CI 已由素材区裁定完毕，它已挂起。裁定内容如下，请阅读后继续工作：

${response}`
				: `素材区已完成处理并挂起。交接文档 handoff/mat-to-ws.md 内容如下，请阅读后继续工作：

${response}`;
			if (wsSession.isStreaming) await wsSession.followUp(msg);
			else await wsSession.prompt(msg);
		}
	}

	/** 素材区阶段：唤醒（或复用）素材区会话。判断性 CI 用最小提示（只含该请求）；常规让位注入完整交接。 */
	async startMaterialPhase(run: RunRecord, wsSession: AgentSession): Promise<void> {
		this.bus.emit({ runId: run.runId, ts: Date.now(), type: "phase_change", from: "ws", to: "mat" });
		const matSession = await buildMaterialSession(run, this.bus, this);
		let prompt: string;
		if (run.pendingJudgment) {
			prompt = [
				"判断性 CI 请求（mini-yield）：工作区通过素材 API 调用了你定义为 judgment 的端点，只需处理这一个请求。",
				`action: ${run.pendingJudgment.action}`,
				`params: ${JSON.stringify(run.pendingJudgment.params)}`,
				"",
				"请亲自裁定（可读材料/跑代码/看库），然后调用 yield_back_to_workspace，response 写清裁定结论与理由——它就是返回给工作区的结果。不要处理其它任何事情。",
			].join("\n");
		} else {
			const handoffFile = join(run.dir, "handoff", "ws-to-mat.md");
			const doc = existsSync(handoffFile) ? readFileSync(handoffFile, "utf8") : "（交接文档缺失）";
			prompt = [
				"工作区 agent 已让位，轮到你值班。以下是它留下的交接文档：",
				"",
				doc,
				"",
				"你的职责：针对卡点做出回应——按需从素材库（materials/library/，只读）选材、整理/撰写/挑选材料（写入 materials/ 下，路径在你的回应中告知），",
				"登记 selected/index.json 简介，或对目标提出修正建议；如需新增 API 能力，写 materials/policy/api-extensions.js 并同步 api-contract.md。",
				"只处理本次交接，不要展开与本次卡点无关的工作。",
				"完成后调用 yield_back_to_workspace 工具还位；不调用它你就一直占用协程，工作区会一直挂起。",
			].join("\n");
		}
		if (matSession.isStreaming) await matSession.followUp(prompt);
		else await matSession.prompt(prompt);
	}
}
