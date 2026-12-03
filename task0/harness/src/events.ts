// 观测层 v0：语义事件总线。每条事件落盘 runs/<id>/events.jsonl，并推给 WS 订阅者。
// 事件 schema 按 task0/plan.md §5 演进；v0 只含 run 生命周期与流式片段。

import { mkdirSync, appendFileSync } from "node:fs";
import { join } from "node:path";

export interface HarnessEvent {
	ts: number;
	runId: string;
	type: string;
	[key: string]: unknown;
}

type Listener = (ev: HarnessEvent) => void;

export class EventBus {
	private listeners = new Set<Listener>();

	constructor(private runsRoot: string) {}

	subscribe(fn: Listener): () => void {
		this.listeners.add(fn);
		return () => this.listeners.delete(fn);
	}

	emit(ev: HarnessEvent): void {
		const dir = join(this.runsRoot, ev.runId);
		try {
			mkdirSync(dir, { recursive: true });
			appendFileSync(join(dir, "events.jsonl"), JSON.stringify(ev) + "\n");
		} catch (err) {
			console.error("[eventbus] failed to persist event:", err);
		}
		for (const fn of this.listeners) {
			try {
				fn(ev);
			} catch (err) {
				console.error("[eventbus] listener error:", err);
			}
		}
	}
}
