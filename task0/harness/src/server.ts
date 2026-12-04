// wanderings harness server v2（M2）：协程调度接入。
// ws/mat 两 agent 交替运行；resume 时恢复双会话并按 pendingYield 重入正确阶段。

import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync, readdirSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { EventBus } from "./events.js";
import { RunRegistry, ensureRunsRoot, listWorkspaceFiles, readEvents, saveRunMeta } from "./runs.js";
import {
	humanNudge,
	resumeMaterialSession,
	resumeWorkspaceSession,
	startWorkspaceSession,
} from "./agents.js";
import { Scheduler } from "./scheduler.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const WEB_DIR = join(ROOT, "web");
const RUNS_ROOT = ensureRunsRoot(join(ROOT, "runs"));
const PORT = Number(process.env.PORT ?? 7310);

const bus = new EventBus(RUNS_ROOT);
const registry = new RunRegistry(RUNS_ROOT);
const scheduler = new Scheduler(bus);

// ---- 原型注册表（前端多原型外壳的数据源） ----
const PROTOTYPES = [
	{
		id: "wanderings-harness",
		name: "wanderings · 协程 harness",
		status: "v0-M4",
		description: "工作区/素材区双 agent 协程交替；含让位与交接文档",
	},
];

// ---- WS 广播 ----
const wsClients = new Set<WebSocket>();
bus.subscribe((ev) => {
	const line = JSON.stringify(ev);
	for (const ws of wsClients) {
		if (ws.readyState === ws.OPEN) ws.send(line);
	}
});

const wss = new WebSocketServer({ noServer: true });

// ---- 静态文件 ----
const MIME: Record<string, string> = {
	".html": "text/html; charset=utf-8",
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".json": "application/json",
	".svg": "image/svg+xml",
};

function serveStatic(pathname: string): Promise<{ body: string; type: string } | null> {
	const rel = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
	const file = normalize(join(WEB_DIR, rel));
	if (!file.startsWith(WEB_DIR)) return Promise.resolve(null);
	return readFile(file, "utf8")
		.then((body) => ({ body, type: MIME[extname(file)] ?? "application/octet-stream" }))
		.catch(() => null);
}

function readBody(req: import("node:http").IncomingMessage): Promise<string> {
	return new Promise((resolve, reject) => {
		const chunks: Buffer[] = [];
		req.on("data", (c) => chunks.push(c as Buffer));
		req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
		req.on("error", reject);
	});
}

/** 恢复 run 的双会话；若中断在素材区值班中（pendingYield 挂起），重新进入素材区阶段。 */
async function resumeRun(rec: import("./runs.js").RunRecord): Promise<{ ws: number; mat: number }> {
	const ws = await resumeWorkspaceSession(rec, bus, scheduler);
	let mat = 0;
	try {
		const matSession = await resumeMaterialSession(rec, bus, scheduler);
		mat = matSession.messages.length;
	} catch {
		mat = -1; // 素材区从未启动过（ws 单阶段中断），允许
	}
	if (rec.budgetExhausted) {
		// 停机/人工等待不计入工作预算：resume 视为新工作窗口
		rec.budgetExhausted = false;
		rec.startedAt = Date.now();
		saveRunMeta(rec);
		bus.emit({ runId: rec.runId, ts: Date.now(), type: "budget_reset", note: "resume 重置工作窗口" });
	}
	if ((rec.pendingYield || rec.pendingJudgment) && rec.phase === "mat" && rec.matSession) {
		// fire-and-forget：值班任务可能跑几分钟，不能堵住 resume 响应
		void scheduler.startMaterialPhase(rec, ws).catch((err) => {
			bus.emit({ runId: rec.runId, ts: Date.now(), type: "run_error", error: `resume re-kick: ${String(err)}` });
		});
	}
	if (rec.budget && !rec.budgetTimer) {
		rec.budgetTimer = setTimeout(() => {
			if (!rec.budgetExhausted && rec.session?.isStreaming) {
				rec.budgetExhausted = true;
				saveRunMeta(rec);
				bus.emit({ runId: rec.runId, ts: Date.now(), type: "budget_exhausted", reason: "time" });
				void rec.session?.abort().catch(() => {});
				if (rec.matSession?.isStreaming) void rec.matSession.abort().catch(() => {});
			}
		}, (rec.budget.maxMinutes ?? 20) * 60_000);
	}
	return { ws: ws.messages.length, mat };
}

// ---- HTTP ----
const server = createServer(async (req, res) => {
	const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
	const json = (code: number, data: unknown) => {
		res.writeHead(code, { "content-type": "application/json" });
		res.end(JSON.stringify(data));
	};

	if (url.pathname === "/api/prototypes" && req.method === "GET") {
		return json(200, PROTOTYPES);
	}
	if (url.pathname === "/api/runs" && req.method === "GET") {
		return json(200, { active: registry.list() });
	}

	const runMatch = url.pathname.match(/^\/api\/runs\/([^/]+)(\/[a-z]+)?$/);
	if (runMatch) {
		const rec = registry.get(runMatch[1]);
		if (!rec) return json(404, { error: "run 不存在" });
		const sub = runMatch[2]?.slice(1);

		if (!sub && req.method === "GET") {
			const handoffDir = join(rec.dir, "handoff");
			return json(200, {
				runId: rec.runId,
				prototype: rec.prototype,
				goal: rec.goal,
				status: rec.status,
				phase: rec.phase,
				question: rec.question ?? null,
				completionRequested: !!rec.completionRequested,
				tokensUsed: rec.tokensUsed ?? 0,
				budgetExhausted: !!rec.budgetExhausted,
				budget: rec.budget ?? null,
				pendingYield: rec.pendingYield ?? null,
				startedAt: rec.startedAt,
				wsAttached: !!rec.session,
				matAttached: !!rec.matSession,
				files: listWorkspaceFiles(rec),
				materials: listWorkspaceFiles({ ...rec, workspaceDir: rec.materialsDir } as never),
				handoff: existsSync(handoffDir) ? readdirSync(handoffDir).filter((f) => f.endsWith(".md")) : [],
			});
		}
		if (sub === "events" && req.method === "GET") {
			return json(200, readEvents(RUNS_ROOT, rec.runId));
		}
		if (sub === "handoff" && req.method === "GET") {
			const name = url.searchParams.get("name") ?? "";
			if (!/^[a-z-]+\.md$/.test(name)) return json(400, { error: "非法文件名" });
			const file = join(rec.dir, "handoff", name);
			if (!existsSync(file)) return json(404, { error: "交接文档不存在" });
			return json(200, { name, content: await readFile(file, "utf8") });
		}
		if (sub === "goal") {
			const goalFile = join(rec.workspaceDir, "goal.md");
			if (req.method === "GET") {
				return json(200, {
					goal: existsSync(goalFile) ? await readFile(goalFile, "utf8") : "",
					running: !!rec.session?.isStreaming,
				});
			}
			if (req.method === "PUT") {
				const { goal } = JSON.parse(await readBody(req)) as { goal?: string };
				if (!goal?.trim()) return json(400, { error: "goal 不能为空" });
				await writeFile(goalFile, `# 工作目标\n\n${goal.trim()}\n`, "utf8");
				rec.goal = goal.trim();
				saveRunMeta(rec);
				bus.emit({ runId: rec.runId, ts: Date.now(), type: "goal_edited", by: "human" });
				return json(200, { ok: true, running: !!rec.session?.isStreaming });
			}
		}
		if (sub === "resume" && req.method === "POST") {
			try {
				const counts = await resumeRun(rec);
				return json(200, { ok: true, restoredMessages: counts });
			} catch (err) {
				return json(500, { error: String(err) });
			}
		}
		if (sub === "abort" && req.method === "POST") {
			const { who } = JSON.parse(await readBody(req)) as { who?: "ws" | "mat" };
			const target = who === "mat" ? rec.matSession : rec.session;
			if (!target) return json(400, { error: "目标会话未挂接" });
			if (!target.isStreaming) return json(200, { ok: true, note: "目标并未在运行" });
			void target.abort().then(() => {
				bus.emit({ runId: rec.runId, ts: Date.now(), type: "aborted", who: who ?? "ws", by: "human" });
			});
			return json(200, { ok: true });
		}
		if (sub === "export" && req.method === "GET") {
			// pi 原生会话导出（复用 pi 渲染层，浏览器直接查看完整会话）
			const meta = JSON.parse((await import("node:fs")).readFileSync(join(rec.dir, "run.json"), "utf8")) as {
				wsSessionFile?: string | null;
				matSessionFile?: string | null;
			};
			const agent = url.searchParams.get("agent") === "mat" ? "mat" : "ws";
			const file = agent === "mat" ? meta.matSessionFile : meta.wsSessionFile;
			if (!file || !existsSync(file)) return json(404, { error: "会话文件不存在" });
			try {
				// pi 的 export-html 未从包主入口导出（exports 封锁）——按 D8 直接引安装副本的编译文件
				const exporter = (await import(
					"../node_modules/@earendil-works/pi-coding-agent/dist/core/export-html/index.js"
				)) as { exportFromFile: (p: string, opts?: { outputPath?: string }) => Promise<string> };
				const outPath = join(rec.dir, `session-${agent}.html`);
				await exporter.exportFromFile(file, { outputPath: outPath });
				const html = await (await import("node:fs/promises")).readFile(outPath, "utf8");
				res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
				return res.end(html);
			} catch (err) {
				return json(500, { error: String(err).slice(0, 200) });
			}
		}
		if (sub === "score" && req.method === "POST") {
			const { method, purpose, effect, score, notes } = JSON.parse(await readBody(req)) as {
				method?: string;
				purpose?: string;
				effect?: string;
				score?: number;
				notes?: string;
			};
			if (typeof score !== "number" || score < 1 || score > 10) {
				return json(400, { error: "score 必须是 1-10" });
			}
			bus.emit({
				runId: rec.runId,
				ts: Date.now(),
				type: "human_score",
				method: method ?? "",
				purpose: purpose ?? "",
				effect: effect ?? "",
				score,
				notes: notes ?? "",
			});
			rec.status = "completed";
			rec.completionRequested = false;
			saveRunMeta(rec);
			bus.emit({
				runId: rec.runId,
				ts: Date.now(),
				type: "run_ended",
				how: "scored",
				score,
			});
			return json(200, { ok: true });
		}
		if (sub === "prompt" && req.method === "POST") {
			try {
				const { text, who } = JSON.parse(await readBody(req)) as { text?: string; who?: "ws" | "mat" };
				if (!text?.trim()) return json(400, { error: "text 不能为空" });
				const r = await humanNudge(rec, bus, text.trim(), who);
				return json(200, { ok: true, result: String(r) });
			} catch (err) {
				return json(400, { error: String(err) });
			}
		}
	}

	if (url.pathname === "/api/runs" && req.method === "POST") {
		try {
			const { prototype, goal, question } = JSON.parse(await readBody(req)) as {
				prototype?: string;
				goal?: string;
				question?: string;
			};
			if (!goal?.trim()) return json(400, { error: "goal 不能为空" });
			const proto = prototype ?? PROTOTYPES[0].id;
			if (!PROTOTYPES.some((p) => p.id === proto)) return json(400, { error: `未知原型 ${proto}` });
			const run = registry.create(proto, goal.trim(), question);
			json(200, { runId: run.runId });
			await startWorkspaceSession(run, bus, scheduler);
		} catch (err) {
			json(500, { error: String(err) });
		}
		return;
	}

	const stat = await serveStatic(url.pathname);
	if (stat) {
		res.writeHead(200, { "content-type": stat.type });
		return res.end(stat.body);
	}
	res.writeHead(404, { "content-type": "text/plain" });
	res.end("not found");
});

server.on("upgrade", (req, socket, head) => {
	const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
	if (url.pathname === "/ws") {
		wss.handleUpgrade(req, socket, head, (ws) => {
			wsClients.add(ws);
			ws.send(JSON.stringify({ ts: Date.now(), runId: "", type: "ws_hello", runs: registry.list() }));
			ws.on("close", () => wsClients.delete(ws));
			ws.on("message", () => {
				// v2：前端消息仅作心跳/占位；M4 起承接叫停。
			});
		});
	} else {
		socket.destroy();
	}
});

server.listen(PORT, () => {
	console.log(`[wanderings-harness] listening on http://localhost:${PORT}`);
	console.log(`[wanderings-harness] runs root: ${RUNS_ROOT}`);
});
