// M0 验收：以浏览器同款路径验证 —— WS /ws + POST /api/runs + 流式事件到 agent_settled。
import WebSocket from "ws";

const ws = new WebSocket("ws://localhost:7310/ws");
const seen = [];
let deltas = 0;
let settled = false;

ws.on("message", (data) => {
	const ev = JSON.parse(data.toString());
	seen.push(ev.type);
	if (ev.type === "stream_delta") {
		deltas++;
		if (deltas <= 3) process.stdout.write("[delta] " + ev.text);
	}
	if (ev.type === "message_end" && ev.role === "assistant" && ev.stopReason === "stop") {
		console.log("\n[final]", (ev.textPreview ?? "").slice(0, 120));
	}
	if (ev.type === "agent_settled") settled = true;
});

ws.on("open", async () => {
	console.log("WS connected, posting run...");
	const resp = await fetch("http://localhost:7310/api/runs", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({
			prototype: "wanderings-harness",
			goal: "请不要使用任何工具，直接用两三句话介绍一下你自己，然后结束。",
		}),
	});
	const { runId, error } = await resp.json();
	console.log("runId:", runId, error ?? "");
});

const t0 = Date.now();
const timer = setInterval(() => {
	if (settled || Date.now() - t0 > 90000) {
		clearInterval(timer);
		const counts = {};
		for (const t of seen) counts[t] = (counts[t] ?? 0) + 1;
		console.log("\nevent counts:", JSON.stringify(counts));
		console.log("settled:", settled, "| deltas:", deltas);
		process.exit(settled && deltas > 0 ? 0 : 1);
	}
}, 500);
