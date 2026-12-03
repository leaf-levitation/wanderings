# 顶层架构探索记录

> 人类可读，只记架构级变更（如"把 agent loop 换成另一个东西"），不记日常实现细节。
> 对应 task2 要求："维护一份人类可读，仅涉及顶层架构的探索记录"。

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
