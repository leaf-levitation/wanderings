# 素材 API 契约

> 本契约由素材区 agent 维护。工作区 agent 通过 materials_api 网关调用端点；
> 任何端点的新增/修改都必须同步到这里，写清**全部可能返回**。

## 默认端点（harness 内置）

- `intros` → `{ok:true, intros:[{path,title?,intro}], note?}` 或 `{ok:false, intros:[], note}`（index.json 缺失/损坏时）
- `fetch_full` params:{path} → `{ok:true, path, content, truncated?}` 或 `{ok:false, error:'invalid_path'|'not_found'}`
- `contract` → `{ok:true, contract}`（本文件全文）

## 策略端点（素材区代码定义）

（暂无。素材区新增端点后在此逐个登记：参数、全部可能返回、是否 judgment。）
