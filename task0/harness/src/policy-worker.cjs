// 素材区策略代码的执行沙箱（worker_threads）。
// 协议：主进程 postMessage({ callId, action, params, ctx }) → worker 回 { callId, ok, result|error, escalate }。
// 特殊 action '__meta'：只返回模块的 endpoints 元数据，不调用 handle。
// ctx 是纯数据 { materialsDir, selectedDir, introsIndex }，worker 在此构造读取函数。
'use strict';
const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const policyPath = workerData.policyPath;

function loadPolicy() {
	delete require.cache[require.resolve(policyPath)];
	return require(policyPath);
}

function buildCtxTools(ctx) {
	const safeRead = (p) => {
		if (typeof p !== 'string') return '';
		const full = path.resolve(ctx.materialsDir, p);
		if (!full.startsWith(path.resolve(ctx.materialsDir))) return '';
		try {
			return fs.readFileSync(full, 'utf8');
		} catch {
			return '';
		}
	};
	const listFiles = (dir, prefix) => {
		if (!fs.existsSync(dir)) return [];
		const out = [];
		for (const name of fs.readdirSync(dir)) {
			const rel = prefix ? `${prefix}/${name}` : name;
			const full = path.join(dir, name);
			if (fs.statSync(full).isDirectory()) out.push(...listFiles(full, rel));
			else out.push(rel);
		}
		return out;
	};
	return {
		listSelected: () => listFiles(ctx.selectedDir, 'selected'),
		readSelected: safeRead,
		readIntros: () => (ctx.introsIndex == null ? null : JSON.parse(ctx.introsIndex)),
	};
}

parentPort.on('message', async (msg) => {
	const { callId, action, params, ctx } = msg;
	let out;
	try {
		if (action === '__meta') {
			const mod = loadPolicy();
			// material-api 的 meta() 期望 result 直接就是 endpoints 映射。
			// 早期这里包了 {version, endpoints, hasHandle}，会导致所有策略端点被判为 unknown_action。
			out = {
				callId,
				ok: true,
				result: mod.endpoints ?? {},
			};
		} else {
			const mod = loadPolicy();
			if (typeof mod.handle !== 'function') {
				out = { callId, ok: false, error: 'policy_missing_handle' };
			} else {
				const result = await Promise.race([
					Promise.resolve(mod.handle(action, params, buildCtxTools(ctx))),
					new Promise((_, rej) => setTimeout(() => rej(new Error('policy_timeout')), 5000)),
				]);
				out = { callId, ...(result ?? { ok: false, error: 'policy_empty_result' }) };
			}
		}
	} catch (err) {
		out = { callId, ok: false, error: String((err && err.message) || err) };
	}
	parentPort.postMessage(out);
});
