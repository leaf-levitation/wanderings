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
	/** 协程阶段：当前执行权在谁手上（M2） */
	phase: "ws" | "mat";
	/** 工作区已让位待素材区处理（挂起中） */
	pendingYield?: YieldRequest;
	/** 素材区已还位待回注工作区（瞬时标志） */
	pendingYieldBack?: boolean;
	session?: AgentSession;
	matSession?: AgentSession;
	unsubscribeWs?: () => void;
	unsubscribeMat?: () => void;
	startedAt: number;
}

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
				workspaceDir: rec.workspaceDir,
				materialsDir: rec.materialsDir,
				sessionsWsDir: rec.sessionsWsDir,
				sessionsMatDir: rec.sessionsMatDir,
				phase: rec.phase,
				pendingYield: rec.pendingYield ?? null,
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

	create(prototype: string, goal: string): RunRecord {
		const runId = new Date().toISOString().replace(/[:.]/g, "-");
		const dir = join(this.runsRoot, runId);
		const workspaceDir = join(dir, "workspace");
		const materialsDir = join(dir, "materials");
		const sessionsWsDir = join(dir, "sessions", "workspace");
		const sessionsMatDir = join(dir, "sessions", "materials");
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(materialsDir, { recursive: true });
		mkdirSync(join(dir, "handoff"), { recursive: true });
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
			"# 素材区 agent\n\n你是素材区 agent（策展人）。工作区 agent 与你是协程交替关系：你值班时它完全挂起。\n\n你的领地是 materials/ 目录（含 selected/ 用于放置给工作区的材料）。收到交接后会拿到工作区的卡点自述，请整理/撰写/挑选合适的材料回应，或对目标提出修正建议。只处理当次交接。完成后必须调用 yield_back_to_workspace 还位。\n\n注：素材库（完整材料仓库）将在后续版本以检索 API 形式接入（M3）；当前你只能使用自己目录内的材料。\n",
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
