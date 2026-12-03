// 素材 API 网关（M3）：工作区的"定制 API"。
// 默认端点：intros / fetch_full / contract；其余端点由素材区策略代码提供（worker 沙箱执行）。
// 判断性 CI（策略端点声明 judgment:true）→ mini-yield：工作区阻塞让位，素材区只处理该请求即还位。
// 叫停：策略返回 { escalate } → 挂起等人（D5）。

import { Type } from "typebox";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineTool } from "@earendil-works/pi-coding-agent";
import { saveRunMeta, type RunRecord } from "./runs.js";
import type { EventBus } from "./events.js";
import { PolicyRuntime, type PolicyCallResult } from "./policy.js";

const FETCH_MAX_BYTES = 100 * 1024;

interface MetaEndpoints {
	[action: string]: { description?: string; judgment?: boolean; [k: string]: unknown };
}

export class MaterialApi {
	private runtime: PolicyRuntime;
	private metaCache: { hash: string; endpoints: MetaEndpoints } | null = null;

	constructor(
		private run: RunRecord,
		private bus: EventBus,
	) {
		this.runtime = new PolicyRuntime(run, bus);
	}

	policyStatus() {
		return this.runtime.status();
	}

	private knownEndpoints = new Set<string>();

	private async meta(): Promise<MetaEndpoints> {
		const hash = this.runtime.status().hash;
		if (this.metaCache && this.metaCache.hash === hash) return this.metaCache.endpoints;
		if (hash === "") return {};
		const res = await this.runtime.call("__meta", {});
		const endpoints = res.ok ? ((res.result as MetaEndpoints) ?? {}) : {};
		const fresh = Object.keys(endpoints).filter((k) => !this.knownEndpoints.has(k) && k !== "__meta");
		if (fresh.length > 0) {
			for (const k of fresh) this.knownEndpoints.add(k);
			this.bus.emit({
				runId: this.run.runId,
				ts: Date.now(),
				type: "ci_defined",
				endpoints: fresh.map((k) => ({ name: k, judgment: !!endpoints[k]?.judgment })),
			});
		}
		this.metaCache = { hash, endpoints };
		if (hash !== "" && !res.ok) {
			this.bus.emit({
				runId: this.run.runId,
				ts: Date.now(),
				type: "policy_broken",
				error: res.error ?? "unknown",
			});
		}
		return endpoints;
	}

	private readIntros(): { ok: boolean; intros: unknown; note?: string } {
		const idx = join(this.run.materialsDir, "selected", "index.json");
		if (!existsSync(idx)) {
			const selectedDir = join(this.run.materialsDir, "selected");
			const files = existsSync(selectedDir)
				? readdirMd(selectedDir)
				: [];
			return {
				ok: true,
				intros: files.map((f) => ({ path: `selected/${f}`, intro: "（素材区尚未撰写简介）" })),
				note: "selected/index.json 不存在——素材区尚未登记材料简介。",
			};
		}
		try {
			const parsed = JSON.parse(readFileSync(idx, "utf8")) as { materials?: unknown };
			return { ok: true, intros: parsed.materials ?? parsed };
		} catch (err) {
			return { ok: false, intros: [], note: `index.json 损坏: ${String(err).slice(0, 80)}` };
		}
	}

	private fetchFull(params: { path?: string }): { ok: boolean; path?: string; content?: string; truncated?: boolean; error?: string } {
		const rel = (params.path ?? "").replace(/^\/+/, "");
		if (!rel || rel.includes("..")) return { ok: false, error: "invalid_path" };
		const full = join(this.run.materialsDir, rel);
		if (!full.startsWith(this.run.materialsDir)) return { ok: false, error: "invalid_path" };
		if (!existsSync(full)) return { ok: false, error: "not_found", path: rel };
		try {
			const buf = readFileSync(full);
			const truncated = buf.length > FETCH_MAX_BYTES;
			return {
				ok: true,
				path: rel,
				content: buf.subarray(0, FETCH_MAX_BYTES).toString("utf8"),
				truncated,
			};
		} catch (err) {
			return { ok: false, error: String(err).slice(0, 120) };
		}
	}

	gatewayTool() {
		const api = this;
		return defineTool({
			name: "materials_api",
			label: "素材 API",
			description:
				"访问素材区的定制 API。工作区不直接接触素材库；一切素材经此网关。" +
				"端点清单与每个端点\"全部可能返回\"见素材区维护的契约：先调 action='contract' 读契约。" +
				"默认端点：intros（素材区选中材料的全部简介）、fetch_full（按需取原文，params.path）、contract（读契约文本）。" +
				"素材区还可能用代码新增端点（含判断性 CI——调用会阻塞，素材区亲自裁定后回传）。" +
				"返回是 JSON；ok=false 时看 error/errorCode。",
			parameters: Type.Object({
				action: Type.String({ description: "端点名，见契约" }),
				params: Type.Optional(Type.Unknown({ description: "端点参数对象，见契约" })),
			}),
			async execute(_id, params: { action: string; params?: Record<string, unknown> }, _signal, _onUpdate, _ctx) {
				const run = api.run;
				const t0 = Date.now();
				const p = (params.params ?? {}) as Record<string, unknown>;
				let out: { ok?: boolean; escalate?: string; error?: string; [key: string]: unknown } | PolicyCallResult;
				let terminal = false;

				switch (params.action) {
					case "intros":
						out = api.readIntros();
						break;
					case "fetch_full":
						out = api.fetchFull(p as { path?: string });
						break;
					case "contract": {
						const file = join(run.materialsDir, "api-contract.md");
						out = {
							ok: true,
							contract: existsSync(file)
								? readFileSync(file, "utf8")
								: "（素材区尚未撰写契约——请通过 yield_to_materials 让素材区建立契约）",
						};
						break;
					}
					default: {
						const endpoints = await api.meta();
						const ep = endpoints[params.action];
						if (!ep) {
							out = {
								ok: false,
								errorCode: "unknown_action",
								error: `端点 ${params.action} 不存在`,
								available: Object.keys(endpoints),
							};
							break;
						}
						if (ep.judgment) {
							// mini-yield：判断性 CI——阻塞让位，素材区只处理这一个请求
							run.pendingJudgment = { action: params.action, params: p };
							run.phase = "mat";
							saveRunMeta(run);
							api.bus.emit({
								runId: run.runId,
								ts: Date.now(),
								type: "judgment_requested",
								action: params.action,
								params: p,
							});
							return {
								content: [
									{
										type: "text" as const,
										text: `JUDGMENT_DISPATCHED：判断性 CI「${params.action}」已提交素材区裁定。你已挂起；裁定将以新输入返回。现在停止一切工作。`,
									},
								],
								details: { judgment: true, action: params.action },
								terminate: true,
							};
						}
						out = await api.runtime.call(params.action, p);
						if (out.ok === false && !out.escalate) {
							api.bus.emit({
								runId: run.runId,
								ts: Date.now(),
								type: "ci_failed",
								action: params.action,
								error: String(out.error ?? "unknown").slice(0, 160),
							});
						}
						if (out.escalate) {
							run.status = "awaiting_human";
							saveRunMeta(run);
							api.bus.emit({
								runId: run.runId,
								ts: Date.now(),
								type: "ci_escalated",
								action: params.action,
								reason: out.escalate,
							});
							terminal = true;
						}
						break;
					}
				}

				const o = out as { ok?: boolean; escalate?: string };
				api.bus.emit({
					runId: run.runId,
					ts: Date.now(),
					type: "api_call",
					who: "ws",
					action: params.action,
					ok: o.ok !== false && !o.escalate,
					durationMs: Date.now() - t0,
				});
				if (terminal) {
					return {
						content: [
							{
								type: "text" as const,
								text: `ESCALATED：素材区策略要求叫停，等待人类介入。原因见 events。你现在挂起，不要继续工作。`,
							},
						],
						details: { escalated: true },
						terminate: true,
					};
				}
				return {
					content: [{ type: "text" as const, text: JSON.stringify(out) }],
					details: { action: params.action },
				};
			},
		});
	}

}

// 每个 run 一个网关实例（worker 池与元数据缓存绑定在其上）。
const apiInstances = new Map<string, MaterialApi>();

export function getMaterialApi(run: RunRecord, bus: EventBus): MaterialApi {
	let api = apiInstances.get(run.runId);
	if (!api) {
		api = new MaterialApi(run, bus);
		apiInstances.set(run.runId, api);
	}
	return api;
}

import { readdirSync } from "node:fs";
function readdirMd(dir: string): string[] {
	try {
		return readdirSync(dir).filter((f) => f.endsWith(".md"));
	} catch {
		return [];
	}
}
