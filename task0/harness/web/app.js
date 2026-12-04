// wanderings UI v2：只有三样——会话选择、输入、输出。其余一律按需走 API/文件。
"use strict";

const $ = (sel) => document.querySelector(sel);
let activeRunId = "";

const MAX_STREAM_CHARS = 120000; // 环形缓冲，防长 run 卡死

function appendStream(text) {
	const el = $("#stream");
	el.textContent += text;
	if (el.textContent.length > MAX_STREAM_CHARS) {
		el.textContent = el.textContent.slice(-MAX_STREAM_CHARS);
	}
	el.scrollTop = el.scrollHeight;
}

function tagOf(who) {
	return who === "mat" ? "[素材区] " : "";
}

function wsConnect() {
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	const ws = new WebSocket(`${proto}//${location.host}/ws`);
	ws.onmessage = (m) => {
		let ev;
		try { ev = JSON.parse(m.data); } catch { return; }
		if (ev.type === "ws_hello") { renderRuns(ev.runs ?? []); return; }
		if (!ev.runId || ev.runId !== activeRunId) return;
		if (ev.type === "stream_delta") appendStream(tagOf(ev.who) + ev.text);
		if (ev.type === "budget_exhausted") appendStream(`\n[budget_exhausted ${ev.reason ?? ""}]\n`);
		if (ev.type === "run_ended" || ev.type === "run_resumed") refreshRuns();
	};
	ws.onclose = () => setTimeout(wsConnect, 2000);
}

async function refreshRuns() {
	const data = await (await fetch("/api/runs")).json();
	renderRuns(data.active ?? []);
}

function renderRuns(runs) {
	const bar = $("#chips");
	const sel = activeRunId;
	bar.innerHTML = "";
	for (const r of runs) {
		const b = document.createElement("button");
		b.className = "chip" + (r.runId === sel ? " sel" : "") + (r.status === "completed" ? " done" : "");
		b.textContent = r.runId.slice(5, 19) + " " + r.status.slice(0, 4);
		b.title = r.goal;
		b.onclick = () => selectRun(r.runId);
		bar.appendChild(b);
	}
}

async function selectRun(runId) {
	activeRunId = runId;
	$("#stream").textContent = "";
	renderRuns((await (await fetch("/api/runs")).json()).active ?? []);
	const state = await (await fetch(`/api/runs/${runId}`)).json();
	$("#resume").classList.toggle("hidden", !!state.wsAttached);
	$("#views").classList.toggle("hidden", false);
	$("#view-ws").href = `/api/runs/${runId}/export?agent=ws`;
	$("#view-mat").href = `/api/runs/${runId}/export?agent=mat`;
	// 重放：只取 stream_delta，超出缓冲的自动被裁掉
	const events = await (await fetch(`/api/runs/${runId}/events`)).json();
	for (const ev of events) {
		if (ev.type === "stream_delta") appendStream(tagOf(ev.who) + ev.text);
		if (ev.type === "budget_exhausted") appendStream(`\n[budget_exhausted ${ev.reason ?? ""}]\n`);
	}
	$("#stream").scrollTop = $("#stream").scrollHeight;
}

$("#start").onclick = async () => {
	const goal = $("#goal").value.trim();
	if (!goal) return;
	const question = $("#question").value.trim();
	const resp = await fetch("/api/runs", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ prototype: "wanderings-harness", goal, question }),
	});
	const data = await resp.json();
	if (data.runId) {
		$("#goal").value = "";
		$("#question").value = "";
		await selectRun(data.runId);
	} else {
		alert("启动失败: " + (data.error ?? resp.status));
	}
};

$("#resume").onclick = async () => {
	if (!activeRunId) return;
	const resp = await fetch(`/api/runs/${activeRunId}/resume`, { method: "POST" });
	const data = await resp.json();
	if (data.error) alert("恢复失败: " + data.error);
	else await selectRun(activeRunId);
};

wsConnect();
refreshRuns();
