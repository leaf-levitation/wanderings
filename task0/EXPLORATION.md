# 顶层架构探索记录

> 人类可读，只记架构级变更（如"把 agent loop 换成另一个东西"），不记日常实现细节。
> 对应 task2 要求："维护一份人类可读，仅涉及顶层架构的探索记录"。

## 2025-12-03 · M2 完成：协程交替（task0 架构核心落地）

- **机制发现**：pi 的 `AgentToolResult.terminate: true` 可使 agent 循环在工具批次后**机械停止**——协程让位不需要 abort()、不靠提示词自觉，让位工具返回 terminate 即挂起。这是把"休息是工作的一部分"落成机械保证的关键原语。
- **架构事实**：① 工作区挂 `yield_to_materials`（blocker_note 必填——探索必须有靶子），素材区挂 `yield_back_to_workspace`；② 调度器（scheduler.ts）状态机：ws settle 且 pendingYield → 唤醒素材区（交接文档内容内联注入为值班任务）；mat settle 且 pendingYieldBack → 交接文档回注工作区（idle 则 prompt、streaming 则 followUp）；③ 两会话各自持久目录 sessions/{workspace,materials}/；④ run.json 持久化 phase/pendingYield，重启后在正确阶段重入；⑤ 双方各有一份 AGENTS.md 角色提示（M5 再精修）。
- **验收证据**：让位诱发型目标（"你对海一无所知"）全链路走通：工作区自述卡点让位 → 素材区产出 18KB 素材包+取舍说明 → 还位 → 工作区读料写诗并标注取材来源；双向交接文档落盘 handoff/；phase 徽章与交接查看器 UI 渲染正确。
- **环境坑**：用户的浏览器是 **Edge，休眠标签页（sleeping tabs）会冻结后台测试页**——症状：页内 fetch/异步 evaluate/screenshot 全部挂起而同步 DOM 查询正常。对策：browser_switch_tab 唤醒后再操作；涉及自动化验证的页面要保持前台。
- **下一站 M3**：素材 API 网关——渐进式披露端点（简介+按需原文）、钩子沙箱（超时/故障隔离）、契约文档机制、mini-yield 判断性 CI。

## 2025-12-03 · M1 完成：工作区最小环 + 会话跨重启持久

- **新架构事实**：① 会话文件自包含——每个 run 的 pi session 存 `runs/<id>/sessions/`（`SessionManager.create/continueRecent` 的自定义 sessionDir），trajectory 交付物不再散落在全局 `~/.pi`；② run 元数据持久化——`run.json`（goal/status/sessionFile），server 重启时从磁盘重建注册表，上次 running 的标记为 interrupted；③ goal.md 成为活文档——`PUT /api/runs/:id/goal` 人工编辑，同时同步 run.json；④ 人工追问——`POST /api/runs/:id/prompt`，空闲时直入 prompt、运行中 followUp 排队（pi 原生 steer/followUp 机制）。
- **验收证据**：重启 → resume（挂回 7 条历史消息）→ 探针提问，agent 准确答出重启前创建的文件内容（purple-elephant-42）；goal 编辑写入并同步；UI 面板（goal 编辑器/文件列表/追问框/恢复按钮）全部渲染正确。
- **踩坑记录**：AgentSession 无 `disposed` 属性（类型上只有 dispose 方法），挂接判断用 `run.session` 存在性；`session.prompt()` 返回 void、`followUp()/steer()` 返回 QueuedInputDisposition。
- **下一站 M2**：协程交替——yield 工具、交接文档 schema、素材区会话、调度器（同一时刻至多一个 agent 在跑）。

## 2025-12-03 · M0 完成：vendor 骨架 + 单会话经 server 跑通

- **已达成**：pi monorepo（@228040f，无子模块）vendor 至 `task0/harness/vendor/pi/`；server（node:http + ws）起服务；`createAgentSession` 以 deepseek-flash 建工作区会话，goal 即首条 prompt；run 目录（workspace/materials/handoff + events.jsonl）落地；WS 流式事件到 `agent_settled` 全链路验证通过（脚本 `scripts/m0-ws-check.mjs`，65 deltas）。
- **踩坑记录**：① `createAgentSession` 的 `model` 必须传 `ModelRuntime.getAvailable()` 返回的**完整对象**（传 `{provider,id}` 引用会报 `No API provider registered for api: undefined`——运行时按对象上的 `api` 字段找适配器）；② 杀 server 用 `taskkill //F //IM node.exe` 的窗口标题过滤器杀不掉后台进程，必须按端口号杀（`netstat -ano | grep 7310`），否则旧进程继续用旧代码服务新请求，症状像"改了没生效"；③ Windows 控制台显示中文乱码是显示层假象，验证存储编码要用 `PYTHONIOENCODING=utf-8` 读文件本体。
- **待办**：M0 正式验收的最后一步（浏览器 UI 目视流式输出）需要 Chrome 开启远程调试（`chrome://inspect/#remote-debugging` 勾选 Discover network targets），或用户直接打开 http://localhost:7310 目测。
- **下一站 M1**：工作区最小环——goal.md 活文档 + 产出目录 + UI 状态面板 + **会话跨 server 重启持久**（pi session 按 cwd 持久化，恢复指定会话需用 `SessionManager` 装载历史条目再建会话，参见 examples/sdk/11-sessions.ts）。

## 2025-12-03 · 立项：M0 vendor 骨架

**基线架构（来自 task0/plan.md 的 22 条钉死决策）**

- 双 agent 协程：工作区 agent 与素材区 agent 交替运行，绝不同时工作；切换即让位（yield）。
- 心智模型：工作区 = 拥有定制 API 的 coding agent；素材区 = 用代码写策略的策展人，影响工作区只能走 API。
- 判断性 CI = 会阻塞的 API 调用（mini-yield）：唤醒素材区处理一件事即归还执行权。
- 完成 = 一种判断性 CI；通过后仍需人类经前端确认；单 agent 不得自我认证完成。
- 观测层是一等交付物：语义事件 JSONL 落盘，session JSONL（pi 原生）+ 事件流共同构成 trajectory。

**决策 1：pi 的 vendor 策略（对 plan.md D8 的施工细化）**

- 克隆 `earendil-works/pi` monorepo 源码到 `task0/harness/vendor/pi/`，去除内嵌 `.git`，作为普通文件入库——真 vendor，改哪是哪。
- M0 阶段 harness 的 npm 依赖先指向**已发布的** `@earendil-works/*` 1.7.0（精确锁版本）；源码放在手边，需要未暴露钩子时，改 vendor 源码 → 本地构建 → 依赖切到 `file:` 指向 vendor 包。升级 = 手动搬运上游补丁，不做长期 fork 管理。
- 落选：git submodule（改源码+交叉构建摩擦大）；完全自写循环（放弃现成 session/tools/compaction，工程量不值）。

**决策 2：harness 的代码位置与形态**

- `task0/harness/` = 一个 npm 包（server），`web/` 子目录放纯静态前端（无构建链，v0 不引 React）。
- 前端是**多原型可插拔外壳**：左侧列出已注册的原型后端（v0 只有 wanderings-harness 一个），右侧是该原型的运行视图 + 反馈/打分通道。原型注册表写死在前端配置里，加原型 = 加一个条目。

**决策 3：server 最小技术面**

- Node + TypeScript，`node:http` 起服务（不引 express），`ws` 做 WebSocket（流式输出给前端）。
- v0 路由面：`GET /`（外壳）、`GET /api/prototypes`、`POST /api/runs`（建 run）、`WS /ws`（事件流）。其余等 M2/M3 再长。
- 模型：DeepSeek v4.1 flash，凭据走 pi 的 `~/.pi` 存储默认发现，运行配置记录 model ID。
