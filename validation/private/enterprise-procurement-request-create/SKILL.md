---
name: "procurement-request"
description: "自由组合采购表单发现能力，并在明确创建时进入受约束校验与写入流程"
---

# 采购申请填写与创建

本 Skill 是指导型知识；F07 的文件传输以及 F08/F09 的校验后创建子图受 `workflow.json` 硬约束。用户只询问字段、选项或政策时不得进入创建流程。

## 工具

- `list_procurement_scenarios`：发现采购场景。
- `get_base_application_fields`：读取本地采购申请区 18 类字段元数据。
- `get_organization_profile_fields`：读取组织合作档案 18 类字段元数据。
- `list_procurement_purchase_types`：按场景取得采购类型与来源 ID。
- `list_procurement_departments`：按场景/类型取得部门与来源 ID。
- `get_form_procurement_policy_fields`：取得专项要求 18 类字段与政策请求 ID。
- `upload_procurement_attachment`：在用户批准后把内存中的文件名、类型和 base64 内容上传为 token。
- `validate_procurement_request`：校验完整 request，不创建记录。
- `create_procurement_request`：在本次确认后使用同一 request 和 checkId 创建一次。

## 能力路由

参数核对：选项链使用 `scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`departmentCode`、`departmentOptionSetId`；上传使用 `fileName`、`mediaType`、`contentBase64`；校验使用完整 `request`；创建使用同一个 `request` 和该次校验得到的 `validationCheckId`。

1. 根据用户缺失的信息调用 F01；F02 与 F03 互不依赖，可以并行。
2. 用 `scenario` 调 F04；用户选定 `purchaseType` 后，把 F04 的 `optionSetId` 作为 `purchaseTypeOptionSetId` 调 F05。
3. 用户选定 `departmentCode` 后，把两级来源 ID 一起交给 F06；保留 F06 的政策 `requestId`。
4. 元数据用于解释合法字段、选项、默认值和约束。根据用户意图填写三个 section；不要把 `fields`、`profile` 或 `policies` 数组直接当成值。
5. 没有附件时跳过 F07。需要附件时，Host 先确认选择/发送动作，再传 `fileName`、`mediaType`、`contentBase64`；把返回 token 写入对应附件数组，遵守每区 `maxFiles`。
6. 用户只想检查内容时调用 F08 后结束。只有用户明确要求创建，才进入下述受约束子图。

## 工作流

只读 Tool 仍可按需自由组合，无需每次运行全部能力。只有发生文件传输或创建时，才进入以下对应的硬约束子图。

1. 形成完整 `request`，其中 selectionContext 分别使用 F04、F05、F06 的来源 ID；顶层标题/金额与 base section 相同。
2. 调用 `validate_procurement_request`。校验失败时停止。
3. Host 向用户展示本地目标、申请摘要、附件数量、将创建一条记录、禁止自动重试；把确认绑定到该 request digest 和 F08 的 `checkId`。
4. 用户本次明确确认后，把完全相同的 `request` 和作为 `validationCheckId` 的 checkId 交给 `create_procurement_request`，只调用一次。

Skill 不能替代 Host 确认，也不能放宽 Function/API 的 token、正文一致性或回执校验。

## 输出

字段与选项 Tool 返回元数据和来源 ID；上传返回可写入附件数组的 token；F08 返回校验结果和 checkId；只有 F09 的合法 201 回执才表示创建成功。按用户问题组织必要结果，不输出私有 evidenceRef、内部基准路径或整份无关元数据。

逐 Tool 契约可能出现的关键字段为：`options`、`fields`、`requestId`、`view`、`profile`、`optionSetId`、`policies`；上传结果含 `token`、`fileName`、`mediaType`、`size`、`status`；校验结果含 `valid`、`result`、`checkId`；创建回执含 `receiptId`、`createdAt`。不要把校验结果误报成创建回执。

## 失败处理

- 来源 ID 不同源或过期：刷新产生该 ID 的只读 Tool，不猜测 ID。
- F07 被拒绝：报告文件名、媒体类型或大小不符合公开约束；不得改为读取本机路径。
- F08 返回业务拒绝或缺少合法 checkId：不要调用 F09。
- F09 返回冲突、服务端错误、超时、断连或响应丢失：不要自动重试；将副作用状态报告为未知并要求人工核查。
- 成功只以 F09 的合法 201 创建回执为准，F08 的校验回执不是创建成功。

## 安全

Agent 可以自由组合只读 Tool，不必运行完整链。MCP dry-run 只用于核对输入、目标和副作用摘要，不替代 Host 确认，也不代表上传或创建已执行。上传与创建必须分别动作时确认；F07 不接收本机路径，F09 最多调用一次且不自动重试。任何未知副作用结果都先人工核查。
