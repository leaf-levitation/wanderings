// run 管理 v1（M1）：run 元数据持久化（run.json）+ 自包含会话目录 + 从磁盘重建注册表。
// 目录布局按 plan.md §3.2：runs/<id>/{workspace,materials,handoff,sessions,events.jsonl,run.json}

import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { EventBus, HarnessEvent } from "./events.js";
import { loadPrompts } from "./prompts.js";

export interface YieldRequest {
	blocker_note: string;
	request?: string;
}

export interface RunRecord {
	runId: string;
	prototype: string;
	goal: string;
	dir: string;
	workspaceDir: string;
	materialsDir: string;
	sessionsWsDir: string;
	sessionsMatDir: string;
	status: "running" | "awaiting_human" | "interrupted" | "completed" | "aborted";
	/** 实验问题预注册（D3/M4）：本 run 想验证什么，防止事后挑数据 */
	question?: string;
	/** 完成申请进行中（工作区调了 request_completion，等素材区裁定 + 人工确认） */
	completionRequested?: boolean;
	/** 契约文档上次快照哈希（M4：contract_changed 事件检测） */
	lastContractHash?: string;
	/** 预算（M6）：单任务上限，两 agent 共享同一池 */
	budget?: { maxMinutes: number; maxTokens: number };
	/** 已消耗 token（含缓存命中，跨两 agent 累加） */
	tokensUsed?: number;
	/** 预算耗尽标志（触发后调度器不再重入任何阶段） */
	budgetExhausted?: boolean;
	/** 预算硬计时器（非持久，进程内） */
	budgetTimer?: ReturnType<typeof setTimeout>;
	/** 提示词版本（M5）：本 run 使用的 prompts/ 快照 */
	promptVersion?: string;
	/** 协程阶段：当前执行权在谁手上（M2） */
	phase: "ws" | "mat";
	/** 工作区已让位待素材区处理（挂起中） */
	pendingYield?: YieldRequest;
	/** 判断性 CI 进行中（工作区阻塞等裁定，M3） */
	pendingJudgment?: { action: string; params: Record<string, unknown> };
	/** 素材区已还位待回注工作区（瞬时标志） */
	pendingYieldBack?: boolean;
	session?: AgentSession;
	matSession?: AgentSession;
	unsubscribeWs?: () => void;
	unsubscribeMat?: () => void;
	startedAt: number;
}

const LIBRARY_PATH =
	process.env.WANDERINGS_LIBRARY ?? "C:\\Users\\31360\\Desktop\\P01-toy\\scp-wiki-base";

export function runJsonPath(rec: Pick<RunRecord, "dir">): string {
	return join(rec.dir, "run.json");
}

export function saveRunMeta(rec: RunRecord): void {
	writeFileSync(
		runJsonPath(rec),
		JSON.stringify(
			{
				runId: rec.runId,
				prototype: rec.prototype,
				goal: rec.goal,
				status: rec.status,
				startedAt: rec.startedAt,
				question: rec.question ?? null,
				completionRequested: rec.completionRequested ?? false,
				promptVersion: rec.promptVersion ?? null,
				workspaceDir: rec.workspaceDir,
				materialsDir: rec.materialsDir,
				sessionsWsDir: rec.sessionsWsDir,
				sessionsMatDir: rec.sessionsMatDir,
				phase: rec.phase,
				pendingYield: rec.pendingYield ?? null,
				pendingJudgment: rec.pendingJudgment ?? null,
				budget: rec.budget ?? null,
				tokensUsed: rec.tokensUsed ?? 0,
				budgetExhausted: !!rec.budgetExhausted,
				pendingYieldBack: rec.pendingYieldBack ?? false,
				wsSessionFile: rec.session?.sessionFile ?? null,
				matSessionFile: rec.matSession?.sessionFile ?? null,
			},
			null,
			2,
		),
		"utf8",
	);
}

export class RunRegistry {
	private runs = new Map<string, RunRecord>();

	constructor(private runsRoot: string) {
		loadFromDisk(runsRoot, this.runs);
	}

	list(): Array<Pick<RunRecord, "runId" | "prototype" | "status" | "goal" | "startedAt">> {
		return [...this.runs.values()]
			.sort((a, b) => a.startedAt - b.startedAt)
			.map((r) => ({
				runId: r.runId,
				prototype: r.prototype,
				status: r.status,
				goal: r.goal,
				startedAt: r.startedAt,
			}));
	}

	get(runId: string): RunRecord | undefined {
		return this.runs.get(runId);
	}

	create(prototype: string, goal: string, question?: string): RunRecord {
		const budget = { maxMinutes: 20, maxTokens: 20_000_000 };
		const runId = new Date().toISOString().replace(/[:.]/g, "-");
		const dir = join(this.runsRoot, runId);
		const workspaceDir = join(dir, "workspace");
		const materialsDir = join(dir, "materials");
		const sessionsWsDir = join(dir, "sessions", "workspace");
		const sessionsMatDir = join(dir, "sessions", "materials");
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(materialsDir, { recursive: true });
		mkdirSync(join(dir, "handoff"), { recursive: true });
		mkdirSync(join(materialsDir, "selected"), { recursive: true });
		mkdirSync(join(materialsDir, "policy"), { recursive: true });
		mountLibrary(join(materialsDir, "library"));
		writeFileSync(join(materialsDir, "api-contract.md"), bootstrapContract(), "utf8");
		mkdirSync(sessionsWsDir, { recursive: true });
		mkdirSync(sessionsMatDir, { recursive: true });
		writeFileSync(join(workspaceDir, "goal.md"), `# 工作目标\n\n${goal}\n`, "utf8");
		const prompts = loadPrompts();
		writeFileSync(join(workspaceDir, "AGENTS.md"), prompts.workspace +"\n", "utf8");
		writeFileSync(join(materialsDir, "AGENTS.md"), prompts.materials +"\n", "utf8");
		const rec: RunRecord = {
			runId,
			prototype,
			goal,
			dir,
			workspaceDir,
			materialsDir,
			sessionsWsDir,
			sessionsMatDir,
			status: "running",
			phase: "ws",
			question: question?.trim() || undefined,
			promptVersion: prompts.version,
			budget,
			tokensUsed: 0,
			startedAt: Date.now(),
		};
		saveRunMeta(rec);
		this.runs.set(runId, rec);
		return rec;
	}
}

/** 服务重启后从磁盘重建注册表；上次"running"的 run 标记为 interrupted（会话文件仍在，可 resume）。 */
function loadFromDisk(runsRoot: string, into: Map<string, RunRecord>): void {
	if (!existsSync(runsRoot)) return;
	for (const name of readdirSync(runsRoot)) {
		const dir = join(runsRoot, name);
		const metaFile = join(dir, "run.json");
		if (!existsSync(metaFile)) continue;
		try {
			const meta = JSON.parse(readFileSync(metaFile, "utf8")) as Partial<RunRecord>;
			const rec: RunRecord = {
				runId: meta.runId ?? name,
				prototype: meta.prototype ?? "wanderings-harness",
				goal: meta.goal ?? "",
				dir,
				workspaceDir: meta.workspaceDir ?? join(dir, "workspace"),
				materialsDir: meta.materialsDir ?? join(dir, "materials"),
				sessionsWsDir: meta.sessionsWsDir ?? join(dir, "sessions", "workspace"),
				sessionsMatDir: meta.sessionsMatDir ?? join(dir, "sessions", "materials"),
				status: meta.status === "running" ? "interrupted" : (meta.status ?? "interrupted"),
				phase: meta.phase ?? "ws",
				pendingYield: meta.pendingYield ?? undefined,
				pendingJudgment: meta.pendingJudgment ?? undefined,
				pendingYieldBack: false,
				budget: meta.budget ?? { maxMinutes: 20, maxTokens: 20_000_000 },
				tokensUsed: meta.tokensUsed ?? 0,
				budgetExhausted: !!meta.budgetExhausted,
				startedAt: meta.startedAt ?? 0,
			};
			into.set(rec.runId, rec);
		} catch (err) {
			console.error(`[registry] failed to load run meta ${name}:`, err);
		}
	}
}

export function ensureRunsRoot(root: string): string {
	mkdirSync(root, { recursive: true });
	return root;
}

/** 把素材库以 junction 形式挂载到素材区领地内（best-effort；失败仅记录）。 */
function mountLibrary(linkPath: string): void {
	try {
		if (!existsSync(LIBRARY_PATH)) {
			console.warn(`[library] 素材库路径不存在: ${LIBRARY_PATH}`);
			return;
		}
		if (existsSync(linkPath)) return;
		const { symlinkSync } = await_import_fs();
		symlinkSync(LIBRARY_PATH, linkPath, "junction");
	} catch (err) {
		console.warn(`[library] 挂载失败（不影响运行）: ${String(err).slice(0, 120)}`);
	}
}

// ESM 下的 require 替身（junction 用）
import { symlinkSync as _symlinkSync } from "node:fs";
function await_import_fs() {
	return { symlinkSync: _symlinkSync };
}

/** v0 契约骨架：默认端点的全部可能返回。素材区 agent 负责追加它自己新增的端点。 */
function bootstrapContract(): string {
	return [
		"# 素材 API 契约",
		"",
		"> 本契约由素材区 agent 维护。工作区 agent 通过 materials_api 网关调用端点；",
		"> 任何端点的新增/修改都必须同步到这里，写清**全部可能返回**。",
		"",
		"## 默认端点（harness 内置）",
		"",
		"- `intros` → `{ok:true, intros:[{path,title?,intro}], note?}` 或 `{ok:false, intros:[], note}`（index.json 缺失/损坏时）",
		"- `fetch_full` params:{path} → `{ok:true, path, content, truncated?}` 或 `{ok:false, error:'invalid_path'|'not_found'}`",
		"- `contract` → `{ok:true, contract}`（本文件全文）",
		"",
		"## 策略端点（素材区代码定义）",
		"",
		"（暂无。素材区新增端点后在此逐个登记：参数、全部可能返回、是否 judgment。）",
		"",
	].join("\n");
}

/** 读取 run 的 events.jsonl（前端重连历史 run 用）。 */
export function readEvents(runsRoot: string, runId: string): HarnessEvent[] {
	const file = join(runsRoot, runId, "events.jsonl");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as HarnessEvent);
}

/** 列出工作区文件（相对路径）。 */
export function listWorkspaceFiles(rec: RunRecord, prefix = ""): string[] {
	const base = join(rec.workspaceDir, prefix);
	if (!existsSync(base)) return [];
	const out: string[] = [];
	for (const name of readdirSync(base, { withFileTypes: true })) {
		const rel = prefix ? `${prefix}/${name.name}` : name.name;
		if (name.isDirectory()) out.push(...listWorkspaceFiles(rec, rel));
		else out.push(rel);
	}
	return out.sort();
}
