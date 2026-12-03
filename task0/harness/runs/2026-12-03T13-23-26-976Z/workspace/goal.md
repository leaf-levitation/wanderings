# 工作目标

写一份SCP风格的文档（500字以内，含格式：项目编号/项目等级/描述）。约束：你对SCP一无所知，所有SCP知识必须来自素材区。步骤建议：先调 materials_api(action=intros) 看现状；若为空或不适用，调用 yield_to_materials 让素材区从素材库选材并按需建立 API 扩展（含一个名为 evaluate_draft 的判断性端点用于评审草稿是否贴合素材）；等素材区回应后，经 API 取简介与原文写作；写完调用 evaluate_draft 提交草稿获取裁定；按裁定决定是否修改，然后结束。
