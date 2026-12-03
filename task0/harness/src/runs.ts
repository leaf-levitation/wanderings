// run 管理 v1（M1）：run 元数据持久化（run.json）+ 自包含会话目录 + 从磁盘重建注册表。
// 目录布局按 plan.md §3.2：runs/<id>/{workspace,materials,handoff,sessions,events.jsonl,run.json}

import { mkdirSync, writeFileSync, existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { EventBus, HarnessEvent } from "./events.js";

export interface RunRecord {
	runId: string;
	prototype: string;
	goal: string;
	dir: string;
	workspaceDir: string;
	sessionsDir: string;
	status: "running" | "awaiting_human" | "interrupted" | "completed" | "aborted";
	session?: AgentSession;
	unsubscribe?: () => void;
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
				sessionsDir: rec.sessionsDir,
				sessionFile: rec.session?.sessionFile ?? null,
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
		const sessionsDir = join(dir, "sessions");
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(join(dir, "materials"), { recursive: true });
		mkdirSync(join(dir, "handoff"), { recursive: true });
		mkdirSync(sessionsDir, { recursive: true });
		writeFileSync(join(workspaceDir, "goal.md"), `# 工作目标\n\n${goal}\n`, "utf8");
		const rec: RunRecord = {
			runId,
			prototype,
			goal,
			dir,
			workspaceDir,
			sessionsDir,
			status: "running",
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
				sessionsDir: meta.sessionsDir ?? join(dir, "sessions"),
				status: meta.status === "running" ? "interrupted" : (meta.status ?? "interrupted"),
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
