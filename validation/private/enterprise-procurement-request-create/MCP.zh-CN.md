# C002 MCP：采购申请能力包

> 私有人工文档。不得由测试站点发布，不得复制到 Web2Skill 工作区或公共报告。

本 Case 的 Golden 是 **1 个 stdio MCP Server、9 个独立 MCP Tool、9 个具名 Function**。F01 至 F08 可以按目标自由组合；F09 只允许进入受约束写入子图后调用。旧版把六次请求包进 `create_procurement_request` 的实现已经作废。

| # | Tool | Function export | 输入 | 输出 | 副作用 |
| --- | --- | --- | --- | --- | --- |
| F01 | `list_procurement_scenarios` | `listProcurementScenarios` | `{}` | `options` | read/local |
| F02 | `get_base_application_fields` | `getBaseApplicationFields` | `{}` | `fields`（18 类） | read/local |
| F03 | `get_organization_profile_fields` | `getOrganizationProfileFields` | `{}` | `requestId/view/profile`（18 类） | read |
| F04 | `list_procurement_purchase_types` | `listProcurementPurchaseTypes` | `scenario` | `options/optionSetId` | read |
| F05 | `list_procurement_departments` | `listProcurementDepartments` | `scenario`、`purchaseType`、`purchaseTypeOptionSetId` | `options/optionSetId` | read |
| F06 | `get_form_procurement_policy_fields` | `getFormProcurementPolicyFields` | `scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`departmentCode`、`departmentOptionSetId` | `policies/requestId`（18 类） | read |
| F07 | `upload_procurement_attachment` | `uploadProcurementAttachment` | `fileName`、`mediaType`、`contentBase64` | `token/fileName/mediaType/size/status` | create attachment token |
| F08 | `validate_procurement_request` | `validateProcurementRequest` | 完整 `request` | `valid/result/checkId` | read validation |
| F09 | `create_procurement_request` | `createProcurementRequest` | 与 F08 相同的 `request`、`validationCheckId` | `receiptId/status/createdAt` | create record |

## 独立能力约束

- F01/F02 在 dry-run 与 live 中均为 0 HTTP；F02 返回字段元数据，不是已填写的业务正文。
- F03 至 F06 每次调用最多发一个 GET。F05 校验采购类型选项集同源；F06 同时校验类型和部门选项集同源。
- F07 禁止 `filePath`。`fileName` 不得含路径分隔符；`mediaType` 仅允许 text/plain、application/pdf、image/png；`contentBase64` 必须是规范 base64，解码后 1 至 262144 字节。Function 以 multipart 单次 POST 上传，响应必须与输入名称、类型、字节数一致并返回合法 token。选择和发送文件前由 Host 动作时确认。
- F08/F09 的 `request` 是完整 ProcurementRequest 领域对象：顶层选择、标题、申请人、部门、金额、三项来源 ID，以及三个各含 18 类业务值的 section。元数据响应不能当作 section 值直接提交；顶层标题/金额必须与 base section 一致，附件数组只能包含已批准上传的 token。
- F08 只有 `valid=true`、`result=ACCEPTABLE` 和合法 `checkId` 同时成立才成功。
- F09 把 `validationCheckId` 写入校验头，正文必须与生成该 checkId 的 F08 正文 canonical-equal。只有 201 且回执三字段合法才成功；409、5xx、超时或断连不自动重试。

## MCP 运行行为

`tools/list` 必须一次发现以上 9 个 Tool。每个 Tool 只调用它映射的一个 Function；不得调用 F09 时隐式重跑字段发现、政策或校验。dry-run 必须在网络和副作用前短路，返回 `capabilityId`、输入、单能力请求数、目标和副作用摘要。本地能力请求数为 0。

F07/F09 的 annotations 为非只读；F09 非幂等。dry-run 的 `hostConfirmationRequired` 只是供 Host 展示风险，不能用 `confirmed=true` 一类参数伪造用户确认。

## 写入约束

硬链路为 F08 → Host 展示目标、正文摘要、副作用与不重试规则 → Host 将本次确认绑定到 request digest 与 checkId → F09 一次。MCP Server/Function 校验正文和 token，目标 API最终校验摘要；用户确认由 Host 执行。任何单层都不得声称独自完成全部保证。

## 人工验收

人工应分别调用 9 个 Tool，确认 local 零请求、HTTP 单请求、F07 无路径读取、F08/F09 接受完整 request，以及 F09 没有自动重试。还要验证 Agent 能只查字段/政策而不创建，并验证 `workflow.json` 的 owner 与实际代码一致。
