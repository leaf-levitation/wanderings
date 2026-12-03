# 素材 API 契约

> 本契约由素材区 agent 维护。工作区 agent 通过 `materials_api` 网关调用端点；
> 任何端点的新增/修改都必须同步到这里，写清**全部可能返回**。

## 默认端点（harness 内置）

- `intros` → `{ok:true, intros:[{path,title?,intro}], note?}` 或 `{ok:false, intros:[], note}`（index.json 缺失/损坏时）
- `fetch_full` params:{path} → `{ok:true, path, content, truncated?}` 或 `{ok:false, error:'invalid_path'|'not_found'}`
- `contract` → `{ok:true, contract}`（本文件全文）

## 策略端点（素材区代码定义）

策略文件：`policy/api-extensions.js`（CJS，version 1.0.0）。
`check_format` 是纯代码判定，立即返回；`evaluate_draft` 是判断性 CI，调用后工作区阻塞让位，由素材区亲自裁定。

### `check_format`

**judgment:** false　**超时:** 6s（正常毫秒级返回）

机械检查 SCP 短稿的格式硬项与常见问题。不评价文学质量，不做最终裁定。

**params**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | string | 是 | 整篇草稿，Markdown 或纯文本均可；字段可写成 `项目编号：` 或 `**项目编号：**`。 |

**正常返回**

```json
{
  "ok": true,
  "charCount": { "count": 227, "cjk": 153, "latinWords": 6, "within500": true },
  "within500": true,
  "fields": [
    { "name": "项目编号", "present": true, "order": 0, "line": "项目编号：SCP-CN-8123" }
  ],
  "order": { "correct": true, "actual": ["项目编号", "项目等级", "特殊收容措施", "描述"], "expected": ["项目编号", "项目等级", "特殊收容措施", "描述"] },
  "itemNumber": "SCP-CN-8123",
  "itemNumberFormatOk": true,
  "classValue": "Euclid",
  "classKnown": true,
  "classTier": "core",
  "containmentLength": 81,
  "descriptionLead": "SCP-CN-8123是一只始终潮湿的搪瓷杯。……",
  "issues": [
    { "level": "info", "code": "no_appendix", "field": "附录", "message": "未使用附录；500 字短稿可以不加，若加建议只加 2–4 行。" }
  ],
  "verdictHint": "likely_pass",
  "reference": {
    "sample": "library/ 精品原创 SCP 归档 135 篇，131 篇可解析正文；95 篇四字段齐全，93 篇顺序一致",
    "classCounts": { "Euclid": 33, "Keter": 18, "Safe": 17, "Thaumiel": 10, "Neutralized": 3, "Pending": 3, "Necropsar": 4, "Directio/Secret/GIF": 3 },
    "fieldPresence": { "项目编号": "115/131", "项目等级": "98/131", "特殊收容措施": "120/131", "描述": "125/131", "附录": "88/131" },
    "guide": "selected/scp-format-guide.md"
  }
}
```

**返回字段**

- `charCount.count`：去掉空白与 Markdown 标记后的字符数，即“500 字”的核算口径（含标点）。
- `charCount.cjk`：汉字数；`charCount.latinWords`：拉丁词数；`within500`：是否 ≤500。
- `fields[].order`：字段在文中的行首位置；缺字段为 `null`。
- `order.correct`：四字段齐全且严格按 编号 → 等级 → 收容措施 → 描述 排列时为 `true`。
- `itemNumberFormatOk`：是否符合 `SCP-(CN-)数字(-后缀)`；占位符会单独报 error。
- `classTier`：`core`（Safe/Euclid/Keter）、`extended`（Thaumiel/Neutralized/Explained/Pending/Necropsar 等本库出现过的等级）、`unknown`。
- `containmentLength`：收容措施段的去空白字符数。
- `issues[].level`：
  - `error`：必须改（缺字段、顺序错、编号占位、等级非法、字数超 500、收容措施过短）；
  - `warn`：建议改（描述首句未定义、第一人称、情绪化措辞、收容措施不具操作性等）；
  - `info`：可选增强（未用附录、未用 ██ 等）。
- `issues[].code`：稳定机器码，常见值：`missing_field`、`field_order`、`empty_item_number`、`placeholder_item_number`、`item_number_shape`、`empty_class`、`unknown_class`、`extended_class`、`containment_too_short`、`containment_too_long`、`containment_not_operational`、`description_lead`、`first_person`、`emotional_wording`、`over_500`、`no_appendix`、`no_redaction`。
- `verdictHint`：`needs_fix`（有 error）/ `check_details`（仅有 warn）/ `likely_pass`（无 error、无 warn）。

**其它可能返回**

- `{ok:false, error:'invalid_params'}`：`draft` 缺失或不是字符串。
- `{ok:false, error:'empty_draft'}`：`draft` 为空或仅空白。
- `{ok:false, error:'policy_missing'|'policy_broken'|'policy_timeout'|'policy_worker_*'}`：harness 层返回，表示策略文件不可用；可重试或读 `contract` 确认状态。
- 不会 `escalate`，不会叫停。

### `evaluate_draft`

**judgment:** true　**调用效果:** 工作区阻塞让位，素材区只处理这一个请求，处理完 `yield_back_to_workspace`。

把整篇草稿交给素材区，对照 `selected/` 里的格式规范、示例与语气样本，给出**是否贴合素材**的最终裁定与可执行修改意见。

**params**

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `draft` | string | 是 | 整篇草稿。建议先跑 `check_format` 自检，再提交。 |

**调用时工具返回**

```text
JUDGMENT_DISPATCHED：判断性 CI「evaluate_draft」已提交素材区裁定。你已挂起；裁定将以新输入返回。
```

随后工作区会收到一条新输入，正文即 `handoff/mat-to-ws.md` 的内容。格式如下（JSON 放在 ```json 代码块中，前后有简短说明）：

```json
{
  "verdict": "revise",
  "charCount": 438,
  "scores": {
    "format": 4,
    "containment": 5,
    "description": 4,
    "tone": 3,
    "consistency": 5,
    "materialFit": 4
  },
  "total": 25,
  "issues": [
    {
      "severity": "major",
      "field": "描述",
      "quote": "它非常恐怖，让我想起了……",
      "problem": "出现第一人称与情绪化形容词，偏离素材中的临床腔。",
      "fix": "改为“项目会使观察者产生……；该效应持续约……秒”，删去“我”和“恐怖”。"
    }
  ],
  "requiredFixes": [
    "删除描述中的第一人称与“恐怖”等情绪词。",
    "在收容措施中补一句收容失效时的应急流程。"
  ],
  "kept": [
    "四字段顺序正确。",
    "编号与等级匹配，收容措施的具体站点/权限写得像档案。"
  ],
  "note": "整体已接近可提交；先修语气与应急流程，再提交一次即可。"
}
```

**裁定取值（全部可能）**

| `verdict` | 触发条件 | 工作区应做什么 |
| --- | --- | --- |
| `pass` | 四字段齐全且顺序正确；编号非占位；等级合法；去空白字符数 ≤500；无 blocking/major；最多 2 个 minor；总分 ≥24/30。 | 可直接结束，或按 minor 建议微调。 |
| `revise` | 四字段齐全、字数 ≤500，但存在 blocking/major 问题（措施与等级矛盾、描述未定义项目、语气出戏、设定与素材不符、内部矛盾等）。 | 按 `requiredFixes` 逐条修改，改完可再调用一次。 |
| `rewrite` | 缺字段；等级非法；字数 >600；全文不是 SCP 档案（散文/故事/说明文）；或整段抄袭素材原文。 | 重写后再自检；不要只做局部润色。 |

**评分维度**（各 0–5，满分 30）：`format`、`containment`、`description`、`tone`、`consistency`、`materialFit`。

**`issues[].severity`**：`blocking`（必须修，否则不能 pass）、`major`（显著偏离）、`minor`（可选优化）。

**其它可能返回**

- `draft` 缺失/为空：仍返回 `verdict:'rewrite'`，`issues` 中给 `missing_draft`；**不叫停**。
- `draft` 与素材库原文大段重合：返回 `verdict:'rewrite'`，`issues` 中给 `plagiarism`；**不叫停**。
- 极端情况（例如草稿要求素材区提供库外 SCP 设定、或涉及需要人类决策的版权/安全问题）才可能 `escalate`；正常写作评审不会叫停。

## 当前素材清单

`intros` 已登记以下材料（路径均相对 `materials/`）：

- `selected/scp-format-guide.md` — 格式与写作规范（四字段、等级、收容措施、描述、语气、500 字模板、自检与评审标准）。
- `selected/scp-cn-2215-format-essay.md` — 本库元小说，逐段解释档案格式的功能。
- `selected/examples/scp-cn-463.md` — Neutralized 极短标准结构（约 150 字）。
- `selected/examples/scp-cn-3019.md` — 短篇 + 混合等级 + 书信体（约 390 字）。
- `selected/examples/scp-cn-2987.md` — Keter 标准四字段 + 列表 + 脚注（正文约 500 字）。
- `selected/examples/scp-cn-002.md` — Safe + 长附录与基金会官僚腔（约 1800 字）。
- `selected/examples/scp-cn-2435.md` — Euclid 临床描写与表格（约 950 字）。

## 变更记录

- v1.0.0（2026-12-03）：新建 `check_format` 与 `evaluate_draft`；登记 7 份材料。
