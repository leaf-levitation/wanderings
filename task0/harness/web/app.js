// wanderings 外壳 v0：原型列表 + 启动运行 + WS 事件流渲染。
"use strict";

const $ = (sel) => document.querySelector(sel);
let currentProto = null;
let activeRunId = "";

function wsConnect() {
	const proto = location.protocol === "https:" ? "wss:" : "ws:";
	const ws = new WebSocket(`${proto}//${location.host}/ws`);
	ws.onmessage = (m) => {
		let ev;
		try { ev = JSON.parse(m.data); } catch { return; }
		handleEvent(ev);
	};
	ws.onclose = () => setTimeout(wsConnect, 1500);
}

function handleEvent(ev) {
	if (ev.type === "ws_hello") { renderRuns(ev.runs ?? []); return; }
	if (!ev.runId || ev.runId !== activeRunId) {
		renderRunsMetaOnly();
		return;
	}
	if (ev.type === "stream_delta") {
		$("#stream").textContent += ev.text;
		$("#stream").scrollTop = $("#stream").scrollHeight;
	} else if (ev.type === "stream_progress") {
		// 打点即可，避免刷屏
	} else {
		const line = `[${new Date(ev.ts).toLocaleTimeString()}] ${ev.type}${ev.tool ? " · " + ev.tool : ""}${ev.error ? " · " + ev.error : ""}${ev.kind ? " · " + ev.kind : ""}\n`;
		$("#events").textContent += line;
		$("#events").scrollTop = $("#events").scrollHeight;
		if (ev.type === "message_end" && ev.role === "assistant" && ev.errorMessage) {
			$("#stream").textContent += "\n[error] " + ev.errorMessage + "\n";
		}
		if (ev.type === "agent_settled" || ev.type === "run_error") {
			refreshRuns();
		}
	}
}

async function loadPrototypes() {
	const protos = await (await fetch("/api/prototypes")).json();
	const ul = $("#proto-list");
	ul.innerHTML = "";
	for (const p of protos) {
		const li = document.createElement("li");
		li.innerHTML = `${p.name}<div class="desc">${p.description}</div>`;
		li.onclick = () => selectProto(p, li);
		ul.appendChild(li);
	}
	if (protos.length) selectProto(protos[0], ul.firstChild);
}

function selectProto(p, li) {
	currentProto = p;
	document.querySelectorAll("#proto-list li").forEach((el) => el.classList.remove("active"));
	li.classList.add("active");
	$("#proto-title").textContent = `${p.name} · ${p.status}`;
}

async function refreshRuns() {
	const data = await (await fetch("/api/runs")).json();
	renderRuns(data.active ?? []);
}
function renderRunsMetaOnly() { /* 非 run 事件不打扰 */ }

function renderRuns(runs) {
	const bar = $("#runs-bar");
	bar.innerHTML = "";
	for (const r of runs) {
		const span = document.createElement("span");
		span.innerHTML = `<span class="badge ${r.status}">${r.status}</span>${r.runId.slice(0, 19)}`;
		span.style.cursor = "pointer";
		span.title = r.goal;
		span.onclick = () => { activeRunId = r.runId; $("#run-id").textContent = r.runId; $("#stream").textContent = ""; $("#events").textContent = ""; };
		bar.appendChild(span);
	}
}

$("#start").onclick = async () => {
	const goal = $("#goal").value.trim();
	if (!goal || !currentProto) return;
	const resp = await fetch("/api/runs", {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ prototype: currentProto.id, goal }),
	});
	const data = await resp.json();
	if (data.runId) {
		activeRunId = data.runId;
		$("#run-id").textContent = data.runId;
		$("#stream").textContent = "";
		$("#events").textContent = "";
	} else {
		alert("启动失败: " + (data.error ?? resp.status));
	}
};

wsConnect();
loadPrototypes();
refreshRuns();
