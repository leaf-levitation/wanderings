// run 管理 v1（M1）：run 元数据持久化（run.json）+ 自包含会话目录 + 从磁盘重建注册表。
// 目录布局按 plan.md §3.2：runs/<id>/{workspace,materials,handoff,sessions,events.jsonl,run.json}

import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { EventBus, HarnessEvent } from "./events.js";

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
				workspaceDir: rec.workspaceDir,
				materialsDir: rec.materialsDir,
				sessionsWsDir: rec.sessionsWsDir,
				sessionsMatDir: rec.sessionsMatDir,
				phase: rec.phase,
				pendingYield: rec.pendingYield ?? null,
				pendingJudgment: rec.pendingJudgment ?? null,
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
		writeFileSync(
			join(workspaceDir, "AGENTS.md"),
			"# 工作区 agent\n\n你是工作区 agent，负责具体的制作过程。你的工作目标在 goal.md（活文档，可能被人工或探索结果修改，不确定时重读它）。\n\n产出全部写入本目录。遇到卡点、需要新素材、或认为目标需要依据素材修正时，调用 yield_to_materials 工具让位给素材区；调用时必须在 blocker_note 写清卡点（探索必须有靶子）。除此之外不要使用该工具。\n",
			"utf8",
		);
		writeFileSync(
			join(materialsDir, "AGENTS.md"),
			["# 素材区 agent", "", "你是素材区 agent（策展人）。工作区 agent 与你是协程交替关系：你值班时它完全挂起。", "", "## 你的领地", "", "- `library/` —— 素材库（只读挂载的仓库）。用它选材，不要写入。", "- `selected/` —— 你选中并提供给工作区的材料。每份材料配简介，登记到 `selected/index.json`：", "  `{\"materials\":[{\"path\":\"selected/xx.md\",\"title\":\"…\",\"intro\":\"两到三句，说清它是什么、为什么选中\"}]}`。工作区只能通过素材 API 看到这里的简介与按需原文。", "- `policy/api-extensions.js` —— **你写的 API 扩展代码**（CJS）：导出 `{ version, endpoints, handle(action, params, ctx) }`。", "  `endpoints` 里每个端点写清 description、参数、**全部可能返回**；需要素材区亲自裁定的端点加 `judgment: true`。", "  `handle` 里可用 `ctx.listSelected() / ctx.readSelected(path) / ctx.readIntros()`。", "  像 coding agent 一样：能用代码实现的任务适配功能就写代码，不限定方向。", "- `api-contract.md` —— API 契约，由你维护。新增/修改端点、判断性 CI、叫停条件时**必须同步更新契约**。", "", "## 判断性 CI 与叫停", "", "- `judgment: true` 端点：工作区调用时阻塞让位，你带着自己的记忆醒来，只处理这一个请求，处理后 yield_back（response 即裁定）。", "- `handle` 返回 `{ escalate: \"理由\" }` 会叫停整个 run 等待人类介入——只在真正需要人时用。", "", "## 职责", "", "收到交接后：按卡点从素材库选材（读原文、写简介、登记 index.json）、按需撰写/整理材料、或对目标提出修正建议。", "只处理当次交接。完成后必须调用 yield_back_to_workspace 还位。", ""].join("\n"),
			"utf8",
		);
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
