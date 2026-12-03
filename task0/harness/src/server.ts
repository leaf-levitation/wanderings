// wanderings harness server v0（M0）：静态外壳 + 原型注册表 + run 创建 + WS 事件流。
// 不引 express；路由面按 EXPLORATION.md 决策 3。

import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { WebSocketServer, type WebSocket } from "ws";
import { EventBus } from "./events.js";
import { RunRegistry, ensureRunsRoot, listRunIds } from "./runs.js";
import { startWorkspaceSession } from "./agent.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");
const WEB_DIR = join(ROOT, "web");
const RUNS_ROOT = ensureRunsRoot(join(ROOT, "runs"));
const PORT = Number(process.env.PORT ?? 7310);

const bus = new EventBus(RUNS_ROOT);
const registry = new RunRegistry(RUNS_ROOT);

// ---- 原型注册表（前端多原型外壳的数据源） ----
const PROTOTYPES = [
	{
		id: "wanderings-harness",
		name: "wanderings · 协程 harness",
		status: "v0-M0",
		description: "工作区/素材区双 agent 协程；当前仅工作区单会话",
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
		return json(200, { active: registry.list(), historical: listRunIds(RUNS_ROOT) });
	}
	if (url.pathname === "/api/runs" && req.method === "POST") {
		const chunks: Buffer[] = [];
		req.on("data", (c) => chunks.push(c as Buffer));
		req.on("end", async () => {
			try {
				const { prototype, goal } = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
					prototype?: string;
					goal?: string;
				};
				if (!goal?.trim()) return json(400, { error: "goal 不能为空" });
				const proto = prototype ?? PROTOTYPES[0].id;
				if (!PROTOTYPES.some((p) => p.id === proto)) return json(400, { error: `未知原型 ${proto}` });
				const run = registry.create(proto, goal.trim());
				json(200, { runId: run.runId });
				await startWorkspaceSession(run, bus);
			} catch (err) {
				json(500, { error: String(err) });
			}
		});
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
			ws.on("message", (data) => {
				// v0：前端消息仅作心跳/占位；M1 起承接目标编辑与叫停。
				void data;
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
