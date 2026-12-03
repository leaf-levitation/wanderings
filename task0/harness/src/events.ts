// 观测层（M4 定稿）：语义事件总线。每条事件落盘 runs/<id>/events.jsonl，并推给 WS 订阅者。
//
// 事件 schema（v1，全量清单——离线重放的依据）：
//
// 生命周期：
//   run_started   { phase, model, goal, sessionFile? }          run 创建并开始工作区阶段
//   run_resumed   { who?, sessionFile, messageCount }            server 重启后会话恢复
//   run_ended     { how: 'scored'|'aborted', score? }            人工评分或中止后终结
//   run_error     { error }                                       异常
//   aborted       { who, by }                                     人工中止某阶段
//
// 协程：
//   phase_change  { from, to }                                    执行权转移
//   yield_requested { who, blocker_note?, request?, response? }   让位申请（ws 带卡点自述；mat 带回应）
//   judgment_requested  { action, params }                        判断性 CI 提交（工作区阻塞）
//   judgment_resolved   { action }                                裁定回注工作区
//   completion_requested { summary }                              工作区申请完成（D22）
//   completion_verdict  { verdict, reasons }                      素材区裁定 complete/incomplete
//
// 素材 API：
//   api_call      { who, action, ok, durationMs }                 网关调用（含机械 CI）
//   ci_defined    { endpoints[] }                                 素材区新增策略端点
//   ci_failed     { action, error }                               策略端点调用失败
//   ci_escalated  { action, reason }                              叫停等人
//   policy_reloaded { hash } / policy_broken { error }            策略文件变更/损坏
//   contract_changed { hash }                                     契约文档变更
//   material_offered { files, introsCount }                        还位时提供的材料清单
//
// 人工：
//   human_nudge   { who?, queued, mode, text }                    人工追问
//   goal_edited   { by }                                          goal.md 被人工修改
//   human_score   { method, purpose, effect, score, notes? }      评分协议（D16）
//
// 流式（高频，重放时拼回正文）：
//   stream_delta  { who, text } / stream_progress { who, kind }
//   message_end   { who, role, stopReason, errorMessage?, textPreview }
//   tool_start    { who, tool } / agent_start { who } / agent_settled { who }
//   pi_other      { who, kind }                                    pi 未映射事件压缩转发
//
// 通用字段：ts、runId。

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
