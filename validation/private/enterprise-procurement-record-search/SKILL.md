---
name: "supplier-catalog"
description: "按用户目标自由组合供应商目录的八项只读 MCP 能力"
---

# 供应商目录检索

这是指导型 Skill，不是强制 Workflow。八个 Tool 都是可独立使用的只读能力；应根据用户已经提供的信息和目标选择最少调用集合，不得把它们固定串成一次页面级流程。

## 工具

- `list_procurement_scenarios`：用户不知道合法采购场景或只想查看场景时使用。
- `list_service_provinces`：用户不知道合法服务省份或只想查看省份时使用。
- `get_supplier_table_context`：需要理解高级筛选字段、选项和约束时使用。
- `list_procurement_purchase_types`：用户给出场景后获取可选类型与 `optionSetId`。
- `get_table_procurement_policy_fields`：需要当前场景/类型的政策字段或为搜索取得 `requestId` 时使用。
- `list_service_cities`：用户给出省份后获取城市与 `optionSetId`。
- `search_suppliers`：查询、筛选、翻页和排序；同一个 Tool 可以多次调用。
- `get_supplier_detail`：用户已有合法 ID 或从搜索结果选中供应商后读取详情。

## 能力路由

参数核对：采购链使用 `scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`policyRequestId`；区域链使用 `province`、`serviceProvince`、`serviceCity`、`serviceCityOptionSetId`；搜索能力还接受 `keyword`、`filters`、`page`、`pageSize`、`sortBy`、`sortOrder`，详情能力接受 `supplierId`。来源 ID 是上游 Tool 的输出，不得由 Agent 猜测。

1. 先判断用户只想查选项、政策、城市、列表还是详情；不需要完成完整页面流程。
2. 用户已经给出合法场景、类型以及仍有效的来源 ID 时，可跳过 T01/T04；省市同理。
3. 按采购维度搜索时，先取得 T04 的 `optionSetId`，再用 T05 取得 `requestId`，把四项采购参数一起交给 T07。
4. 按区域搜索时，先用 T06 取得城市和 `optionSetId`，把省份、城市和城市选项集 ID 一起交给 T07。
5. 同时按采购与区域筛选时合并两组参数，只调用一次 T07。翻页或改排序时继续调用 T07，不重新发现静态选项；只有上游选择变化或来源 ID 失效时才刷新。
6. 用户只要详情且已有合法 `supplierId` 时直接调用 T08；否则先用 T07 搜索并让用户或上下文确定目标，不默认第一条就是目标。

## 工作流

本 Case 没有强制 Workflow。下面的顺序只是推荐路由；Agent 可以按需自由选择和组合只读 Tool，并根据用户已有信息跳过、增补或重排，不必每次运行完整调用链。来源 ID 的同源约束由 Function 和目标 API 强制执行。

## 输出

选项类结果保留 label/value 关系和来源 ID；列表结果报告匹配总数、当前页、排序和必要供应商摘要；详情结果明确它对应的供应商 ID。不要把来源 ID 解释为业务内容，也不要向用户泄露本私有基准的 evidenceRef。

逐 Tool 契约可能出现的关键字段为：`options`、`requestId`、`view`、`profile`、`optionSetId`、`policies`、`cities`、`items`、`total`、`page`、`pageSize`、`sort`，以及详情中的 `id`、`code`、`name`、`status`。只展示当前问题所需字段。

## 失败处理

- 上游选项不含用户值时停止并请用户改选，不猜测替代值。
- 来源 ID 过期或不同源时刷新产生该 ID 的 Tool，再重试尚未执行的只读步骤。
- 请求失败、响应缺字段或详情 404 时报告对应能力失败；不要把空对象当成功。
- 只读调用可以由 Agent 在用户目标不变时调整组合，但不进行无上限自动重试。

## 安全

本包全部 Tool 均为只读；此 Skill 不创建、修改或删除数据，不需要强制 Workflow。调用前可以使用 MCP dry-run 核对参数和目标，不把 dry-run 当业务成功。表格高级筛选里的 Upload 仍由独立 UI_MATRIX 录制覆盖，不属于本 8 Tool 包；不要把任意本机路径传给这些 Tool。
