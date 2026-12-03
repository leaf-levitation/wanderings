# 素材 API 契约

> 本契约由素材区 agent 维护。工作区 agent 通过 materials_api 网关调用端点；
> 任何端点的新增/修改都必须同步到这里，写清**全部可能返回**。

## 默认端点（harness 内置）

- `intros` → `{ok:true, intros:[{path,title?,intro}], note?}` 或 `{ok:false, intros:[], note}`（index.json 缺失/损坏时）
- `fetch_full` params:{path} → `{ok:true, path, content, truncated?}` 或 `{ok:false, error:'invalid_path'|'not_found'}`
- `contract` → `{ok:true, contract}`（本文件全文）

## 策略端点（素材区代码定义）

实现文件：`policy/api-extensions.js`。**注意：该文件处于 harness 的 `"type":"module"` 作用域内，必须用 ESM `export`（`module.exports` 会被静默忽略，导出为空对象）。** 所有端点均为纯本地确定性计算，无副作用、无 judgment、不阻塞。

### `glossary`

查询「时间线＝进程」既定术语表（源自 SCP-CN-1050《史观偏离指数评测标准》，共 18 条）。

参数：

- `term`：`string`，可选。做**包含匹配**，同时匹配术语名、别名与释义正文。

返回：

- 不带 `term`：`{ok:true, count:18, entries:[{term, alias:string[], meaning:string}]}`
- 带 `term` 且有命中：`{ok:true, count:N, entries:[...]}`（同上结构）
- 带 `term` 但无命中：`{ok:true, count:0, entries:[], note:"no match，可改用不带 term 的调用查看全表"}`
- `term` 非字符串：`{ok:false, error:"invalid_params"}`

### `check_terms`

把一段草稿贴进来做术语与口径体检，不修改原文，只返回 findings。

参数：

- `text`：`string`，必填。草稿正文。

返回：

- 正常：`{ok:true, checked_chars:number, findings:[{level:"warn"|"info", rule:string, match?:string, index?:number, hint:string}], summary:string}`
  - `rule` 取值：
    - `drift_term` —— 出现与既定体系冲突的写法（拟人化的「宇宙意志／时间线之神」；「杀死／关闭／删除时间线」；以「平行宇宙／平行世界」作术语定义；「复制出一个世界」）。
    - `coef_out_of_range` —— 偏离系数 > 1.0（上限即最终分离点）。
    - `coef_without_event` —— 系数 > 0.5 但全文无「不可逆偏差事件／最终分离」依据。
    - `termination_without_events` —— 出现进程终止描写，但全文未提三事件准则或朱君定律。
  - `text` 为空串或非字符串：`{ok:false, error:"invalid_params"}`
- 未知 action：`{ok:false, error:"unknown_action"}`

## 选材与写作口径（素材区备注，非端点）

`selected/mechanism-notes.md` 是本轮交接的导航页：它把 1050 的既定体系整理成「分叉—调度—终止」对照表，并说明其余五篇材料各补哪个侧面。工作区动笔前建议先读它，可避免自造一套与素材库冲突的机制。
