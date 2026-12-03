// run 管理 v0：一个 run = runs/<id>/ 目录 + 一个工作区 agent 会话。
// 目录布局按 plan.md §3.2 预留（materials/handoff 属于 M2/M3）。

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
	status: "running" | "awaiting_human" | "completed" | "aborted";
	session?: AgentSession;
	unsubscribe?: () => void;
	startedAt: number;
}

export class RunRegistry {
	private runs = new Map<string, RunRecord>();

	constructor(private runsRoot: string) {}

	list(): Array<Pick<RunRecord, "runId" | "prototype" | "status" | "goal" | "startedAt">> {
		return [...this.runs.values()].map((r) => ({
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
		mkdirSync(workspaceDir, { recursive: true });
		mkdirSync(join(dir, "materials"), { recursive: true });
		mkdirSync(join(dir, "handoff"), { recursive: true });
		writeFileSync(join(workspaceDir, "goal.md"), `# 工作目标\n\n${goal}\n`, "utf8");
		const rec: RunRecord = {
			runId,
			prototype,
			goal,
			dir,
			workspaceDir,
			status: "running",
			startedAt: Date.now(),
		};
		this.runs.set(runId, rec);
		return rec;
	}
}

export function ensureRunsRoot(root: string): string {
	mkdirSync(root, { recursive: true });
	return root;
}

/** 读取历史 run 的 events.jsonl（M4 重放前的临时入口）。 */
export function readEvents(runsRoot: string, runId: string): HarnessEvent[] {
	const file = join(runsRoot, runId, "events.jsonl");
	if (!existsSync(file)) return [];
	return readFileSync(file, "utf8")
		.split("\n")
		.filter((l) => l.trim())
		.map((l) => JSON.parse(l) as HarnessEvent);
}

export function listRunIds(runsRoot: string): string[] {
	if (!existsSync(runsRoot)) return [];
	return readdirSync(runsRoot).filter((d) => existsSync(join(runsRoot, d, "events.jsonl")));
}
