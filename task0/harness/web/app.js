// wanderings 外壳 v1：原型列表 + 启动/恢复运行 + goal 活文档 + 人工追问 + WS 事件流渲染。
"use strict";

const $ = (sel) => document.querySelector(sel);
let currentProto = null;
let activeRunId = "";
let streamHadDelta = false;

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

function appendStream(text) {
	$("#stream").textContent += text;
	$("#stream").scrollTop = $("#stream").scrollHeight;
}

async function handleEvent(ev) {
	if (ev.type === "ws_hello") { renderRuns(ev.runs ?? []); return; }
	if (ev.type === "run_started" || ev.type === "run_resumed") refreshRuns();
	if (!ev.runId || ev.runId !== activeRunId) return;
	if (ev.type === "stream_delta") {
		streamHadDelta = true;
		appendStream((ev.who === "mat" ? "[素材区] " : "") + ev.text);
	} else if (ev.type === "stream_progress") {
		// 打点即可，避免刷屏
	} else {
		const line = `[${new Date(ev.ts).toLocaleTimeString()}] ${ev.type}${ev.tool ? " · " + ev.tool : ""}${ev.error ? " · " + ev.error : ""}${ev.kind ? " · " + ev.kind : ""}\n`;
		$("#events").textContent += line;
		$("#events").scrollTop = $("#events").scrollHeight;
		if (ev.type === "message_end" && ev.role === "assistant" && ev.errorMessage) {
			appendStream("\n[error] " + ev.errorMessage + "\n");
		}
		if (ev.type === "phase_change") setPhase(ev.to);
		if (ev.type === "run_resumed") appendStream(`\n[已恢复会话，共 ${ev.messageCount} 条历史消息]\n`);
		if (ev.type === "agent_settled" || ev.type === "run_error" || ev.type === "run_resumed") refreshRuns();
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

function renderRuns(runs) {
	const bar = $("#runs-bar");
	const selected = activeRunId;
	bar.innerHTML = "";
	for (const r of runs) {
		const span = document.createElement("span");
		span.className = "run-chip" + (r.runId === selected ? " selected" : "");
		span.innerHTML = `<span class="badge ${r.status}">${r.status}</span>${r.runId.slice(0, 19)}`;
		span.title = r.goal;
		span.onclick = () => selectRun(r.runId);
		bar.appendChild(span);
	}
}

async function selectRun(runId) {
	activeRunId = runId;
	streamHadDelta = false;
	$("#run-id").textContent = runId;
	$("#stream").textContent = "";
	$("#events").textContent = "";
	renderRuns((await (await fetch("/api/runs")).json()).active ?? []);
	const state = await (await fetch(`/api/runs/${runId}`)).json();
	$("#resume").classList.toggle("hidden", !!state.wsAttached);
	setPhase(state.phase);
	$("#file-list").innerHTML = (state.files ?? []).map((f) => `<li>${f}</li>`).join("") || "<li class='dim'>（空）</li>";
	$("#handoff-list").innerHTML = (state.handoff ?? []).map((h) => `<li data-name="${h}">${h}</li>`).join("") || "<li class='dim'>（无）</li>";
	document.querySelectorAll("#handoff-list li").forEach((li) => {
		li.onclick = () => viewHandoff(runId, li.dataset.name);
	});
	const goalData = await (await fetch(`/api/runs/${runId}/goal`)).json();
	$("#goal-file").value = goalData.goal ?? "";
	const events = await (await fetch(`/api/runs/${runId}/events`)).json();
	for (const ev of events) {
		if (ev.type === "stream_delta") {
			const tag = ev.who === "mat" ? "[素材区] " : "";
			$("#stream").textContent += tag + ev.text;
		} else {
			const line = `[${new Date(ev.ts).toLocaleTimeString()}] ${ev.who ? ev.who + " · " : ""}${ev.type}${ev.tool ? " · " + ev.tool : ""}${ev.kind ? " · " + ev.kind : ""}\n`;
			$("#events").textContent += line;
		}
	}
	$("#stream").scrollTop = $("#stream").scrollHeight;
	$("#events").scrollTop = $("#events").scrollHeight;
}

function setPhase(phase) {
	const el = $("#phase");
	el.textContent = phase ? `协程: ${phase === "ws" ? "工作区" : "素材区"}` : "";
	el.className = `phase-badge ${phase ?? "dim"}`;
}

async function viewHandoff(runId, name) {
	const data = await (await fetch(`/api/runs/${runId}/handoff?name=${name}`)).json();
	$("#handoff-view").textContent = data.content ?? data.error ?? "";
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

$("#save-goal").onclick = async () => {
	if (!activeRunId) return;
	const goal = $("#goal-file").value;
	const resp = await fetch(`/api/runs/${activeRunId}/goal`, {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ goal }),
	});
	const data = await resp.json();
	$("#goal-hint").textContent = data.ok ? (data.running ? "已保存（agent 运行中，建议用追问告知其重读）" : "已保存") : "失败: " + data.error;
	setTimeout(() => ($("#goal-hint").textContent = ""), 4000);
};

$("#send-nudge").onclick = async () => {
	if (!activeRunId) return;
	const text = $("#nudge").value.trim();
	if (!text) return;
	const resp = await fetch(`/api/runs/${activeRunId}/prompt`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ text }),
	});
	const data = await resp.json();
	if (data.error) alert("发送失败: " + data.error);
	else $("#nudge").value = "";
};

wsConnect();
loadPrototypes();
refreshRuns();
