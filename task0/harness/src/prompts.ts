// 提示词层（M5）：所有 agent 角色与调度器注入文案收拢到 prompts/ 目录，可版本化、可做变体实验。
// run 创建时把角色提示写入各自领地的 AGENTS.md；promptVersion 记录进 run.json 与 run_started 事件。

import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const PROMPTS_DIR = join(import.meta.dirname ?? __dirname, "..", "prompts");

export interface PromptSet {
	workspace: string;
	materials: string;
	scheduler: Record<string, string>;
	version: string;
}

let cache: { mtimeKey: string; set: PromptSet } | null = null;

function read(file: string): string {
	return readFileSync(join(PROMPTS_DIR, file), "utf8");
}

/** 解析 [section] 分块的调度器文案文件。 */
function parseSections(text: string): Record<string, string> {
	const out: Record<string, string> = {};
	let current: string | null = null;
	for (const line of text.split("\n")) {
		const m = line.match(/^\[([a-z_]+)\]$/);
		if (m) {
			current = m[1];
			out[current] = "";
		} else if (current !== null && !line.startsWith("# ")) {
			out[current] += (out[current] ? "\n" : "") + line;
		}
	}
	for (const k of Object.keys(out)) out[k] = out[k].trim();
	return out;
}

export function loadPrompts(): PromptSet {
	const files = ["workspace.md", "materials.md", "scheduler.md"];
	const key = files
		.map((f) => {
			const p = join(PROMPTS_DIR, f);
			return existsSync(p) ? String(readFileSync(p).length) : "0";
		})
		.join("|");
	if (cache && cache.mtimeKey === key) return cache.set;

	const workspace = read("workspace.md").trim();
	const materials = read("materials.md").trim();
	const scheduler = parseSections(read("scheduler.md"));
	const hash = createHash("sha1")
		.update(workspace)
		.update(materials)
		.update(JSON.stringify(scheduler))
		.digest("hex")
		.slice(0, 8);
	const set: PromptSet = { workspace, materials, scheduler, version: `v1-${hash}` };
	cache = { mtimeKey: key, set };
	return set;
}

/** 渲染模板：{{name}} → value。 */
export function render(template: string, vars: Record<string, string>): string {
	return template.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => vars[k] ?? "");
}
