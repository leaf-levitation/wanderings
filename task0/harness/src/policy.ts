// PolicyRuntime（M3）：素材区策略代码的隔离执行器。
// - 每次调用在 worker_threads 里跑（5s 硬超时 + terminate），worker 崩溃不影响主进程（D6 隔离）；
// - 策略文件变更（内容哈希变化）自动重载，并发出 policy_reloaded 事件；
// - 策略缺失/损坏不是错误：API 返回结构化错误（契约中记录）。

import { Worker } from "node:worker_threads";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { EventBus } from "./events.js";
import type { RunRecord } from "./runs.js";

export const POLICY_FILE = "api-extensions.js";

export interface PolicyCallResult {
	ok: boolean;
	error?: string;
	result?: unknown;
	escalate?: string;
}

interface PendingCall {
	resolve: (v: PolicyCallResult) => void;
	timer: ReturnType<typeof setTimeout>;
}

export class PolicyRuntime {
	private worker: Worker | null = null;
	private pending = new Map<string, PendingCall>();
	private lastHash = "";
	private broken = false;

	constructor(
		private run: RunRecord,
		private bus: EventBus,
	) {}

	policyPath(): string {
		return join(this.run.materialsDir, "policy", POLICY_FILE);
	}

	private fileHash(): string {
		const p = this.policyPath();
		if (!existsSync(p)) return "";
		return createHash("sha1").update(readFileSync(p)).digest("hex");
	}

	private killWorker(reason: string) {
		if (this.worker) {
			void this.worker.terminate();
			this.worker = null;
		}
		for (const [, p] of this.pending) {
			clearTimeout(p.timer);
			p.resolve({ ok: false, error: `policy_worker_${reason}` });
		}
		this.pending.clear();
	}

	private spawn(): Promise<Worker> {
		return new Promise((resolve, reject) => {
			const worker = new Worker(join(import.meta.dirname ?? __dirname, "policy-worker.cjs"), {
				workerData: { policyPath: this.policyPath() },
			});
			worker.on("message", (msg: { callId: string } & PolicyCallResult) => {
				const pending = this.pending.get(msg.callId);
				if (pending) {
					clearTimeout(pending.timer);
					this.pending.delete(msg.callId);
					const { callId: _c, ...rest } = msg;
					pending.resolve(rest);
				}
			});
			worker.on("error", (err) => {
				this.worker = null;
				this.killWorker(`error_${err.message.slice(0, 80)}`);
			});
			worker.on("exit", (code) => {
				if (this.worker === worker) this.worker = null;
				if (code !== 0) this.killWorker(`exit_${code}`);
			});
			worker.once("online", () => resolve(worker));
			worker.on("error", (err) => reject(err));
		});
	}

	private async ensureWorker(): Promise<Worker> {
		if (!this.worker) this.worker = await this.spawn();
		return this.worker;
	}

	/** 检查策略文件是否可用（存在且能加载）。 */
	status(): { exists: boolean; hash: string } {
		const p = this.policyPath();
		return { exists: existsSync(p), hash: this.fileHash() };
	}

	async call(action: string, params: Record<string, unknown>): Promise<PolicyCallResult> {
		const hash = this.fileHash();
		if (hash !== this.lastHash) {
			const changed = this.lastHash !== "";
			this.lastHash = hash;
			this.broken = false;
			this.killWorker("reload");
			if (changed && hash !== "") {
				this.bus.emit({
					runId: this.run.runId,
					ts: Date.now(),
					type: "policy_reloaded",
					hash: hash.slice(0, 8),
				});
			}
		}
		if (this.broken) return { ok: false, error: "policy_broken" };
		if (this.lastHash === "") return { ok: false, error: "policy_missing" };

		try {
			const worker = await this.ensureWorker();
			const callId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
			const result = await new Promise<PolicyCallResult>((resolve) => {
				const timer = setTimeout(() => {
					this.pending.delete(callId);
					this.broken = true;
					this.killWorker("timeout");
					resolve({ ok: false, error: "policy_timeout" });
				}, 6000);
				this.pending.set(callId, { resolve, timer });
				void worker.postMessage({ callId, action, params, ctx: this.buildCtx() });
			});
			return result;
		} catch (err) {
			// spawn 失败（语法错误等）：标记损坏直到文件变更
			this.broken = true;
			this.worker = null;
			return { ok: false, error: `policy_load_failed: ${String(err).slice(0, 160)}` };
		}
	}

	private buildCtx() {
		// 纯数据 ctx：worker 线程内自行构造读取函数（postMessage 无法克隆函数）
		const selectedDir = join(this.run.materialsDir, "selected");
		const idx = join(selectedDir, "index.json");
		let introsIndex: string | null = null;
		if (existsSync(idx)) {
			try {
				introsIndex = readFileSync(idx, "utf8");
			} catch {
				introsIndex = null;
			}
		}
		return { materialsDir: this.run.materialsDir, selectedDir, introsIndex };
	}
}

