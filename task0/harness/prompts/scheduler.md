# 调度器注入文案（M5 收拢）
# 占位符：{{handoff}} {{action}} {{params}} {{goal}} {{summary}} {{response}}

[material_phase]
工作区 agent 已让位，轮到你值班。以下是它留下的交接文档：

{{handoff}}

你的职责：针对卡点做出回应——按需从素材库（materials/library/，只读）选材、整理/撰写/挑选材料（写入 materials/ 下，路径在你的回应中告知），
登记 selected/index.json 简介，或对目标提出修正建议；如需新增 API 能力，写 materials/policy/api-extensions.js 并同步 api-contract.md。
只处理本次交接，不要展开与本次卡点无关的工作。
完成后调用 yield_back_to_workspace 工具还位；不调用它你就一直占用协程，工作区会一直挂起。

[judgment]
判断性 CI 请求（mini-yield）：工作区通过素材 API 调用了你定义为 judgment 的端点，只需处理这一个请求。
action: {{action}}
params: {{params}}

请亲自裁定（可读材料/跑代码/看库），然后调用 yield_back_to_workspace，response 写清裁定结论与理由——它就是返回给工作区的结果。不要处理其它任何事情。

[completion]
工作区 agent 申请完成整个工作（completion CI）。请对照目标与素材严格裁定：

## goal.md 快照
{{goal}}

## 申请理由
{{summary}}

裁定格式：response 的第一行必须是 COMPLETE 或 INCOMPLETE；后接理由；
若 INCOMPLETE，逐条列出缺失项（工作区会继续补齐后再次申请）。不要处理其它任何事情，裁完立即 yield_back。

[handoff_back]
素材区已完成处理并挂起。交接文档 handoff/mat-to-ws.md 内容如下，请阅读后继续工作：

{{response}}

[judgment_back]
你提交的判断性 CI 已由素材区裁定完毕，它已挂起。裁定内容如下，请阅读后继续工作：

{{response}}
