# C001 MCP：供应商目录能力包

> 私有人工文档。不得由测试站点发布，不得复制到 Web2Skill 工作区或公共报告。

本 Case 的 Golden 是 **1 个 stdio MCP Server、8 个独立 MCP Tool、8 个同名映射 Function**。所有 Tool 均只读、幂等、无认证；不存在旧版 `search_supplier_catalog` 页面级大 Tool。

| # | Tool | Function export | 输入 | 输出 | 实现 |
| --- | --- | --- | --- | --- | --- |
| T01 | `list_procurement_scenarios` | `listProcurementScenarios` | `{}` | `options` | 本地稳定业务选项，0 HTTP |
| T02 | `list_service_provinces` | `listServiceProvinces` | `{}` | `options` | 本地稳定业务选项，0 HTTP |
| T03 | `get_supplier_table_context` | `getSupplierTableContext` | `{}` | `requestId/view/profile` | 1 GET |
| T04 | `list_procurement_purchase_types` | `listProcurementPurchaseTypes` | `scenario` | `options/optionSetId` | 1 GET |
| T05 | `get_table_procurement_policy_fields` | `getTableProcurementPolicyFields` | `scenario/purchaseType/purchaseTypeOptionSetId` | `policies/requestId` | 1 GET |
| T06 | `list_service_cities` | `listServiceCities` | `province` | `cities/optionSetId` | 1 GET |
| T07 | `search_suppliers` | `searchSuppliers` | 搜索、筛选、因果 ID、分页、排序 | `items/total/page/pageSize/sort` | 1 GET/调用 |
| T08 | `get_supplier_detail` | `getSupplierDetail` | `supplierId` | `supplier` | 1 GET |

T07 的直接输入闭集为：`keyword`、`scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`policyRequestId`、`serviceProvince`、`serviceCity`、`serviceCityOptionSetId`、`filters`、`page`、`pageSize`、`sortBy`、`sortOrder`。这些字段不再套页面级 `input` 包装。

## 逐 Tool 约束

- T01/T02 必须在 dry-run 与 live 中都不发 HTTP；它们作为独立发现能力存在，不只是其他 Tool 的 enum。
- T03 固定读取 `view=table`，必须返回表格视图和字段元数据。
- T04 只接受三个合法场景，响应必须包含非空选项和字符串 `optionSetId`。
- T05 必须拒绝与 `scenario` 不同源的 `purchaseTypeOptionSetId`；响应必须匹配输入场景、类型和 table 视图。
- T06 必须拒绝未知省份，响应省份与 `optionSetId` 必须同源，城市集合不得为空。
- T07 是一个可重复调用的搜索 Tool。初始列表、筛选、分页、排序不是不同 Tool。采购维度只要出现任一字段，就必须同时提供场景、类型、类型选项集 ID、政策请求 ID；区域维度同理必须同时提供省份、城市、城市选项集 ID。`filters` 只允许页面高级筛选闭集，禁止透传任意 query。
- T08 只接受 `SUP-` 加三位数字；404、非 200 或详情 ID 与输入不一致均失败。

## MCP 运行行为

`tools/list` 必须一次发现以上 8 个 Tool。每次 `tools/call` 只执行所选 Function；禁止调用一个 Tool 时隐式运行其余七个 Tool。HTTP Tool 每次调用最多发出其声明的一次请求，任意非允许状态、网络错误或缺失必要输出立即停止，不自动重试。

dry-run 必须在联网前短路，并返回：`dryRun=true`、`capabilityId`、原样 `validatedInput`、只读策略、`implementationKind`、`requestCount` 和目标 origin 摘要。本地 Tool 的 `requestCount=0` 且目标集合为空。

## 因果交接

T04 的 `optionSetId` 可交给 T05/T07；T05 的 `requestId` 可交给 T07；T06 的 `optionSetId` 可交给 T07；T07 的任一合法结果 ID 可交给 T08。Skill 推荐这些路径，但 Function 与目标 API 必须独立校验 token 同源性，不能只相信 Agent 传值。

## 人工验收

人工应分别核对 8 个 Tool 的发现、输入 Schema、Function 映射、HTTP 次数和失败停止，再核对 Agent 能否只调用政策、城市、搜索或详情。旧版“8 次请求由 1 个 Tool 包办”的 PASS 不适用于本能力包。
