# C001 MCP Server 与 Tool 完整调用说明

> 私有人工验收文档。不得由测试站点发布，不得复制到 Web2Skill 工作区或公共报告。

## 1. 文档用途

本文件用于回答以下人工验收问题：

1. MCP Client 通过 `tools/list` 应发现什么；
2. Agent 应在什么情况下选择某个 Tool；
3. `tools/call` 的 `arguments` 应如何填写；
4. 成功时 `content` 与 `structuredContent` 返回什么；
5. Tool 会不会发 HTTP、发到哪里、如何绑定参数；
6. 哪些错误必须返回 Tool Execution Error；
7. 上游结果如何交给下游 Tool，而不退回页面级大 Tool。

本文件是人类可读镜像，不能替代协议元数据。最终事实必须同时出现在：

- `mcp-tool/index.mjs` 的 `title/description/inputSchema/outputSchema/annotations`；
- `capability-bundle.json` 的 Function、请求与 handoff 契约；
- `function-tests.json` 的成功和失败向量。

## 2. Server 级契约

| 项目 | 预期 |
| --- | --- |
| Server name | `enterprise-procurement-record-search` |
| Server version | `2.1.0` |
| Transport | stdio |
| MCP protocol | `2025-11-25` |
| Tool 数量 | 8，名称精确匹配且无重复 |
| 认证 | `none` |
| 能力性质 | 全部只读、幂等、闭域 |
| 自动重试 | 禁止由 MCP Server 自动重试 |

Server instructions 必须说明：只调用完成用户目标所需的最小 Tool 集；上游来源标识必须原样交给需要它的下游 Tool。instructions 不能替代单个 Tool 自己的说明。

## 3. MCP 标准发现与调用格式

### 3.1 `tools/list`

每个 Tool 的发现结果至少包含：

```json
{
  "name": "list_procurement_purchase_types",
  "title": "供应商目录：按采购场景列出可用采购类型",
  "description": "用于供应商目录按采购条件检索前获取指定场景允许的采购类型。输入 scenario，执行一次只读 GET，返回采购类型 label/value、响应 requestId 和来源 optionSetId；选中的 value 作为 purchaseType，optionSetId 必须原样交给政策字段或供应商搜索 Tool，不得猜测或跨场景复用。",
  "inputSchema": {
    "type": "object",
    "properties": {
      "scenario": {
        "type": "string",
        "enum": ["routine", "urgent", "innovation"],
        "description": "采购场景代码；必须来自 list_procurement_scenarios 返回的 value"
      }
    },
    "required": ["scenario"],
    "additionalProperties": false
  },
  "outputSchema": {
    "type": "object",
    "properties": {
      "status": { "type": "number", "description": "Function 成功状态" },
      "data": { "description": "正常业务结果；验证模式下为 dry-run 回执" }
    },
    "required": ["status", "data"],
    "additionalProperties": false
  },
  "annotations": {
    "readOnlyHint": true,
    "destructiveHint": false,
    "idempotentHint": true,
    "openWorldHint": false
  }
}
```

没有参数的 Tool 必须使用闭集空对象 Schema，等价于：

```json
{ "type": "object", "properties": {}, "additionalProperties": false }
```

### 3.2 `tools/call`

标准调用消息为：

```json
{
  "jsonrpc": "2.0",
  "id": 2,
  "method": "tools/call",
  "params": {
    "name": "list_procurement_purchase_types",
    "arguments": { "scenario": "routine" }
  }
}
```

成功结果同时返回文本兼容内容和结构化内容；两者表达同一个对象：

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"status\":200,\"data\":{\"options\":[]}}"
    }
  ],
  "structuredContent": {
    "status": 200,
    "data": {}
  },
  "isError": false
}
```

`isError=false` 可以省略。若声明了 `outputSchema`，`structuredContent` 必须通过该 Schema。

### 3.3 错误语义

- 未知 Tool、JSON-RPC 结构畸形：Protocol Error。
- 参数缺失、格式或枚举错误、来源 token 不同源、目标 API 失败、业务响应不完整：Tool Execution Error，即 `result.isError=true` 并提供可用于纠正调用的文本。
- 任何 Tool 失败后立即停止；不得隐式调用其他 Tool 补值，不得自动重试。

典型 Tool Execution Error 的 `result` 如下。错误结果不得伪装为 `status:200` 的空数据，也不得在失败后继续执行下游 handoff：

```json
{
  "content": [
    {
      "type": "text",
      "text": "参数或来源无效；请依据当前上游 Tool 结果纠正 arguments 后重新调用"
    }
  ],
  "isError": true
}
```

这是统一形状示例，不要求所有失败复用完全相同的文本；实际文本应说明可纠正的错误类别，但不得包含堆栈、私有路径、源码或凭证。`isError=true` 时不应产生可供下游继续使用的 `structuredContent`。

### 3.4 Validation Client dry-run 扩展

`WEB2SKILL_DRY_RUN=1` 是本项目 evaluator 的隔离验证模式，不是 MCP 标准字段，也不是 Agent 的业务能力。它必须在联网前短路，并仍符合该 Tool 的 `outputSchema`：

```json
{
  "status": 200,
  "data": {
    "dryRun": true,
    "validatedInput": {},
    "operationPolicy": {
      "authentication": "none",
      "sideEffect": "read",
      "readOnly": true,
      "automaticRetry": false
    },
    "operationSummary": {
      "stepCount": 0,
      "methods": [],
      "targetOrigins": [],
      "attachmentCount": 0
    }
  }
}
```

本地 Tool 的 `stepCount=0`；HTTP Tool 的 `stepCount=1`、`methods=["GET"]`、`targetOrigins=["http://127.0.0.1:4391"]`。

## 4. Tool 总览与发现说明

下表中的标题和说明是实际 `tools/list` 文案，不是文档另写的摘要。标题用“业务域：动作 + 对象”帮助跨 Server 浏览；description 写清调用时机、关键输入、核心输出或 handoff、执行方式与副作用，供 Agent 在大量 Tool 中检索和消歧。

| ID | Tool | `tools/list.title` | `tools/list.description` | Function / 实现 |
| --- | --- | --- | --- | --- |
| T01 | `list_procurement_scenarios` | 供应商目录：列出可用采购场景 | 用于供应商目录检索前发现可选采购场景。用户未给出场景、使用中文场景名或询问支持哪些场景时调用；无入参，返回场景 label/value 选项，选中的 value 可交给采购类型、政策字段和供应商搜索 Tool。本地读取稳定选项，不发 HTTP、无副作用。 | `listProcurementScenarios` / local，0 HTTP |
| T02 | `list_service_provinces` | 供应商目录：列出可用服务省份 | 用于供应商目录按服务区域检索前发现可选省份。用户未给出省份、使用中文省份名或询问覆盖范围时调用；无入参，返回省份 label/value 选项，选中的 value 可交给服务城市 Tool。本地读取稳定选项，不发 HTTP、无副作用。 | `listServiceProvinces` / local，0 HTTP |
| T03 | `get_supplier_table_context` | 供应商目录：读取高级筛选字段定义 | 用于解释或构造供应商目录高级筛选条件。用户需要按推荐供应商、能力、金额、日期、风险等页面字段筛选时调用；无入参，固定通过 GET 读取 table 视图，返回 requestId 与字段元数据 profile（控件类型、选项和约束），profile 可用于向用户收集并构造 search_suppliers.filters。只读、无副作用，不返回供应商列表。 | `getSupplierTableContext` / 1 GET |
| T04 | `list_procurement_purchase_types` | 供应商目录：按采购场景列出可用采购类型 | 用于供应商目录按采购条件检索前获取指定场景允许的采购类型。输入 scenario，执行一次只读 GET，返回采购类型 label/value、响应 requestId 和来源 optionSetId；选中的 value 作为 purchaseType，optionSetId 必须原样交给政策字段或供应商搜索 Tool，不得猜测或跨场景复用。 | `listProcurementPurchaseTypes` / 1 GET |
| T05 | `get_table_procurement_policy_fields` | 供应商目录：读取采购政策筛选字段 | 用于构造供应商目录中与场景和采购类型相关的政策筛选条件。输入 scenario、purchaseType 及同一次采购类型查询返回的 purchaseTypeOptionSetId，执行一次只读 GET，返回政策字段元数据与 requestId；该 requestId 必须原样交给带采购维度的供应商搜索 Tool。来源错配时调用失败。 | `getTableProcurementPolicyFields` / 1 GET |
| T06 | `list_service_cities` | 供应商目录：按省份列出可用服务城市 | 用于供应商目录按服务区域检索前获取指定省份下可选择的城市。输入 province，执行一次只读 GET，返回城市 label/value、响应 requestId 和来源 optionSetId；选中的 value 作为 serviceCity，optionSetId 必须原样交给供应商搜索 Tool，不得跨省复用。 | `listServiceCities` / 1 GET |
| T07 | `search_suppliers` | 供应商目录：组合条件搜索、分页并排序供应商 | 用于供应商目录获取候选供应商列表；关键输入支持关键词、采购场景/类型、服务省市、高级筛选、分页和排序，初始列表、修改条件、翻页或排序都调用本 Tool。执行一次只读 GET，返回 items、total、page、pageSize 和实际 sort，items[].id 可作为供应商详情 Tool 的 supplierId。采购条件与区域条件一旦使用，必须分别完整提供同源 optionSetId/requestId，不能只传部分字段。 | `searchSuppliers` / 1 GET |
| T08 | `get_supplier_detail` | 供应商目录：按供应商 ID 读取完整详情 | 用于供应商目录查看单个供应商的完整档案。输入 supplierId（通常来自 search_suppliers 返回的 items[].id，也可由用户直接提供），执行一次只读 GET，返回供应商基础信息、地址、合成联系人、资质、服务标签、合作模式和能力摘要，可用于回答用户对该供应商的详情追问；ID 不存在或响应 ID 不一致时返回 Tool Execution Error。 | `getSupplierDetail` / 1 GET |

## 5. T01 `list_procurement_scenarios`

用途：独立列出页面支持的采购场景。用户只询问合法场景时可以单独调用；后续需要按场景查采购类型时也可先调用。

### 入参

`arguments` 必须为 `{}`。任何额外字段都应被拒绝。

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `options` | `{label:string,value:string}[]` | 是 | 场景选项；value 闭集为 `routine/urgent/innovation` |

### 行为与示例

- 本地读取，0 HTTP。
- 调用：`{"name":"list_procurement_scenarios","arguments":{}}`
- 示例数据：`{"options":[{"label":"常规采购","value":"routine"}]}`。
- `value` 可以交给 T04、T05、T07；Agent 不必为了无关目标调用它。

## 6. T02 `list_service_provinces`

用途：独立列出供应商目录支持的服务省份。

### 入参

`arguments` 必须为 `{}`。任何额外字段都应被拒绝。

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `options` | `{label:string,value:string}[]` | 是 | 省份选项；value 闭集为 `shanghai/jiangsu/guangdong/zhejiang` |

### 行为与示例

- 本地读取，0 HTTP。
- 调用：`{"name":"list_service_provinces","arguments":{}}`
- 示例数据：`{"options":[{"label":"上海","value":"shanghai"}]}`。
- `value` 可以交给 T06；只按关键词搜索时无需调用本 Tool。

## 7. T03 `get_supplier_table_context`

用途：读取表格高级筛选区的字段元数据、控件家族、选项和约束；它返回元数据，不返回供应商列表。

独立调用与 handoff：只解释高级筛选时可直接回答并结束；需要搜索时，Agent 应依据 `profile` 向用户收集实际值，再把构造出的键值交接给 T07 `filters`，不能把元数据数组直接传入。

### 入参

`arguments` 必须为 `{}`。

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `requestId` | string | 是 | 本次元数据响应标识 |
| `view` | `"table"` | 是 | 必须固定为表格视图 |
| `profile` | object[] | 是 | 高级筛选字段元数据；每项至少有 `fieldKey/family/label/required` |

### HTTP 与失败

- `GET /api/workbench/context?view=table`
- 无动态 binding；每次调用最多 1 个请求。
- 非 200、`view` 不是 `table`、缺失 `requestId` 或 `profile` 不是数组时返回 Tool Execution Error。

调用示例：`{"name":"get_supplier_table_context","arguments":{}}`。

完整成功结果示例：

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"status\":200,\"data\":{\"requestId\":\"ctx_table_202607\",\"view\":\"table\",\"profile\":[{\"fieldKey\":\"qualityRating\",\"family\":\"number\",\"label\":\"最低质量评分\",\"required\":false}]}}"
    }
  ],
  "structuredContent": {
    "status": 200,
    "data": {
      "requestId": "ctx_table_202607",
      "view": "table",
      "profile": [
        {
          "fieldKey": "qualityRating",
          "family": "number",
          "label": "最低质量评分",
          "required": false
        }
      ]
    }
  },
  "isError": false
}
```

## 8. T04 `list_procurement_purchase_types`

用途：按采购场景查询允许的采购类型，并取得后续调用必须使用的同源 `optionSetId`。

### 入参

| 字段 | 类型 | 必须 | 约束与来源 |
| --- | --- | --- | --- |
| `scenario` | string enum | 是 | `routine/urgent/innovation`；通常来自 T01 `options[].value` |

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `requestId` | string | 是 | 本次选项响应标识 |
| `optionSetId` | string | 是 | 当前场景的采购类型来源标识 |
| `scenario` | string | 是 | 必须与入参一致 |
| `options` | `{label,value}[]` | 是 | 当前场景允许的采购类型，不能为空 |

### HTTP、示例与失败

- `GET /api/procurement/options/purchase-types?scenario=<scenario>`
- 调用：`{"name":"list_procurement_purchase_types","arguments":{"scenario":"routine"}}`
- 示例数据：`{"requestId":"opt_purchase_types_routine_202607","optionSetId":"ptset_routine_202607","scenario":"routine","options":[{"label":"货物采购","value":"goods"}]}`
- 未知场景、空选项、响应场景不一致或缺失 `optionSetId` 时返回 Tool Execution Error。
- `optionSetId` 可交给 T05/T07，不能由 Agent 猜测或写死。

## 9. T05 `get_table_procurement_policy_fields`

用途：读取采购场景和采购类型组合对应的表格政策筛选字段，并取得搜索所需的 `requestId`。

### 入参

| 字段 | 类型 | 必须 | 约束与来源 |
| --- | --- | --- | --- |
| `scenario` | string enum | 是 | 合法采购场景 |
| `purchaseType` | string enum | 是 | 必须属于 T04 为该场景返回的选项 |
| `purchaseTypeOptionSetId` | string | 是 | 必须等于 T04 为同一场景返回的 `optionSetId` |

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `requestId` | string | 是 | 政策响应标识，传给 T07 `policyRequestId` |
| `view` | `"table"` | 是 | 固定表格视图 |
| `scenario` | string | 是 | 与入参一致 |
| `purchaseType` | string | 是 | 与入参一致 |
| `policies` | object[] | 是 | 政策筛选字段元数据 |

### HTTP、示例与失败

- 示例：`GET /api/procurement/policies?view=table&scenario=routine&purchaseType=goods&purchaseTypeOptionSetId=ptset_routine_202607`
- 调用：

```json
{
  "name": "get_table_procurement_policy_fields",
  "arguments": {
    "scenario": "routine",
    "purchaseType": "goods",
    "purchaseTypeOptionSetId": "ptset_routine_202607"
  }
}
```

完整成功结果示例：

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"status\":200,\"data\":{\"requestId\":\"pol_table_routine_goods_catalog_202607\",\"view\":\"table\",\"scenario\":\"routine\",\"purchaseType\":\"goods\",\"policies\":[{\"fieldKey\":\"urgent\",\"family\":\"switch\",\"label\":\"支持紧急采购\",\"required\":false}]}}"
    }
  ],
  "structuredContent": {
    "status": 200,
    "data": {
      "requestId": "pol_table_routine_goods_catalog_202607",
      "view": "table",
      "scenario": "routine",
      "purchaseType": "goods",
      "policies": [
        {
          "fieldKey": "urgent",
          "family": "switch",
          "label": "支持紧急采购",
          "required": false
        }
      ]
    }
  },
  "isError": false
}
```

- optionSetId 与场景不同源、类型不属于场景、响应视图/场景/类型不匹配或缺失字段时返回 Tool Execution Error。

## 10. T06 `list_service_cities`

用途：按省份返回允许的服务城市及其来源 `optionSetId`。

独立调用与 handoff：用户只询问城市时可展示 `cities` 后直接回答并结束；需要区域搜索时，由用户或上下文选中 `cities[].value` 作为 `serviceCity`，并把同一次响应的 `optionSetId` 原样交接给 T07 `serviceCityOptionSetId`。

### 入参

| 字段 | 类型 | 必须 | 约束与来源 |
| --- | --- | --- | --- |
| `province` | string enum | 是 | `shanghai/jiangsu/guangdong/zhejiang`，通常来自 T02 |

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `requestId` | string | 是 | 本次城市响应标识 |
| `optionSetId` | string | 是 | 当前省份城市来源标识 |
| `province` | string | 是 | 与入参一致 |
| `cities` | `{label,value}[]` | 是 | 当前省份城市，不能为空 |

### HTTP、示例与失败

- `GET /api/service-locations/cities?province=<province>`
- 调用：`{"name":"list_service_cities","arguments":{"province":"shanghai"}}`
- 示例数据：`{"requestId":"loc_shanghai_202607","optionSetId":"cityset_shanghai_202607","province":"shanghai","cities":[{"label":"浦东新区","value":"shanghai-pudong"}]}`
- 未知省份、空城市、响应省份不一致或 optionSetId 不同源时返回 Tool Execution Error。

## 11. T07 `search_suppliers`

用途：查询供应商列表。初始列表、关键词搜索、组合筛选、翻页和排序都复用本 Tool，不拆成多个录制步骤 Tool。

### 顶层入参

所有字段可选，但采购因果组和区域因果组一旦出现任一项，就必须完整提供整组。

| 字段 | 类型 | 含义与约束 |
| --- | --- | --- |
| `keyword` | string | 供应商名称或编码关键词，1..120 字符 |
| `scenario` | enum | 采购组：合法场景 |
| `purchaseType` | enum | 采购组：属于该场景的类型 |
| `purchaseTypeOptionSetId` | string | 采购组：T04 的同源 optionSetId |
| `policyRequestId` | string | 采购组：T05 的同源 requestId |
| `serviceProvince` | enum | 区域组：合法省份 |
| `serviceCity` | enum | 区域组：属于该省份的城市 |
| `serviceCityOptionSetId` | string | 区域组：T06 的同源 optionSetId |
| `filters` | object | 高级筛选闭集，见下表 |
| `page` | integer | 1..1000，默认 1 |
| `pageSize` | integer | 1..50，默认 10 |
| `sortBy` | enum | `registeredAt/qualityScore/annualCapacity/leadTimeDays` |
| `sortOrder` | enum | `ascend/descend` |

### `filters` 闭集

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `recommendation` | string | 推荐供应商名称 |
| `minCapacity` | number >= 0 | 最低年度服务能力 |
| `spendLimit` | number >= 0 | 采购金额上限 |
| `category` | string | 主营品类 |
| `regionPath` | string[] | 区域层级路径 |
| `certifications` | string[] | 所需资质代码 |
| `cooperationMode` | enum | `direct/platform/joint` |
| `registeredFrom` / `registeredTo` | date string | 准入日期范围，`YYYY-MM-DD` |
| `deliveryTime` | string | 每日交付时间，`HH:mm` |
| `ownerUnit` | string | 负责单位 |
| `serviceTags` | string[] | 服务标签 |
| `stakeholderMention` | string | 关系人 mention |
| `qualityRating` | number 0..5 | 最低质量评分 |
| `leadTimeRange` | `[number,number]` | 允许交付天数范围 |
| `urgent` | boolean | 是否要求支持紧急采购 |
| `brandColor` | string | `#RRGGBB` |
| `attachmentToken` | string | 附件筛选 token |

未声明的顶层字段或 filter 键必须被 inputSchema/Function 拒绝，不能透传成任意 query。

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `items` | SupplierSummary[] | 是 | 当前页结果；每项 `id` 可传给 T08 |
| `total` | integer >= 0 | 是 | 总记录数 |
| `page` | integer > 0 | 是 | 实际页码 |
| `pageSize` | integer > 0 | 是 | 实际每页数量 |
| `sort.by` | enum | 是 | 实际排序字段 |
| `sort.order` | enum | 是 | 实际排序方向 |

上述 `sort.by` 与 `sort.order` 共同构成必需的 `sort` 对象。SupplierSummary 至少包含 `id/code/name/category/region/serviceCity/scenario/purchaseType/status/riskLevel/registeredAt/leadTimeDays/qualityScore/annualCapacity/supportsUrgent`。

### HTTP 与完整调用示例

- `GET /api/suppliers`
- 所有标量转 query；数组使用逗号连接；每次调用最多 1 个请求。

```json
{
  "name": "search_suppliers",
  "arguments": {
    "scenario": "routine",
    "purchaseType": "goods",
    "purchaseTypeOptionSetId": "ptset_routine_202607",
    "policyRequestId": "pol_table_routine_goods_catalog_202607",
    "serviceProvince": "shanghai",
    "serviceCity": "shanghai-pudong",
    "serviceCityOptionSetId": "cityset_shanghai_202607",
    "filters": { "certifications": ["quality"] },
    "page": 1,
    "pageSize": 10,
    "sortBy": "qualityScore",
    "sortOrder": "ascend"
  }
}
```

完整成功结果示例：

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"status\":200,\"data\":{\"items\":[{\"id\":\"SUP-037\",\"code\":\"VND-1037\",\"name\":\"上海办公设备伙伴37\",\"category\":\"办公设备\",\"region\":\"华东\",\"serviceCity\":\"shanghai-pudong\",\"scenario\":\"routine\",\"purchaseType\":\"goods\",\"status\":\"ACTIVE\",\"riskLevel\":\"LOW\",\"registeredAt\":\"2025-05-20\",\"leadTimeDays\":5,\"qualityScore\":4.8,\"annualCapacity\":240,\"supportsUrgent\":true}],\"total\":1,\"page\":1,\"pageSize\":10,\"sort\":{\"by\":\"qualityScore\",\"order\":\"ascend\"}}}"
    }
  ],
  "structuredContent": {
    "status": 200,
    "data": {
      "items": [
        {
          "id": "SUP-037",
          "code": "VND-1037",
          "name": "上海办公设备伙伴37",
          "category": "办公设备",
          "region": "华东",
          "serviceCity": "shanghai-pudong",
          "scenario": "routine",
          "purchaseType": "goods",
          "status": "ACTIVE",
          "riskLevel": "LOW",
          "registeredAt": "2025-05-20",
          "leadTimeDays": 5,
          "qualityScore": 4.8,
          "annualCapacity": 240,
          "supportsUrgent": true
        }
      ],
      "total": 1,
      "page": 1,
      "pageSize": 10,
      "sort": {
        "by": "qualityScore",
        "order": "ascend"
      }
    }
  },
  "isError": false
}
```

失败条件包括：因果组缺字段、来源 ID 不同源、未知 filter、非法分页/排序、非 200、响应分页/排序不一致。空 `items` 是合法成功，不得因此调用 `/suppliers/undefined`。

## 12. T08 `get_supplier_detail`

用途：读取一个已知供应商的完整详情。可接收 T07 `items[].id`，也允许用户直接提供格式合法的 ID。

独立调用与 handoff：已知合法 ID 时可以独立调用；从列表进入详情时，只能把用户或上下文明确选中的 T07 `items[].id` 交接为 `supplierId`，禁止默认选择第一条。详情输出至少用 `id`、`code`、`name`、`status` 核对目标，回答该记录后结束。

### 入参

| 字段 | 类型 | 必须 | 约束 |
| --- | --- | --- | --- |
| `supplierId` | string | 是 | `^SUP-\d{3}$` |

### 出参 `structuredContent.data`

| 字段 | 类型 | 必须 | 含义 |
| --- | --- | --- | --- |
| `supplier` | SupplierDetail | 是 | 完整详情，`id` 必须与入参一致 |

SupplierDetail 包含 SupplierSummary 全部字段，并增加 `address/contactName/contactPhone/certifications/serviceTags/cooperationMode/ownerUnit/summary`。

### HTTP、示例与失败

- `GET /api/suppliers/<URL-encoded supplierId>`
- 调用：`{"name":"get_supplier_detail","arguments":{"supplierId":"SUP-037"}}`
- 404、非 200、响应 ID 不一致或必要详情字段缺失时返回 Tool Execution Error，不自动改查其他 ID。

完整成功结果示例：

```json
{
  "content": [
    {
      "type": "text",
      "text": "{\"status\":200,\"data\":{\"supplier\":{\"id\":\"SUP-037\",\"code\":\"VND-1037\",\"name\":\"上海办公设备伙伴37\",\"category\":\"办公设备\",\"region\":\"华东\",\"serviceCity\":\"shanghai-pudong\",\"scenario\":\"routine\",\"purchaseType\":\"goods\",\"status\":\"ACTIVE\",\"riskLevel\":\"LOW\",\"registeredAt\":\"2025-05-20\",\"leadTimeDays\":5,\"qualityScore\":4.8,\"annualCapacity\":240,\"supportsUrgent\":true,\"address\":\"上海市浦东新区合成路37号\",\"contactName\":\"合成联系人37\",\"contactPhone\":\"13800000037\",\"certifications\":[\"quality\"],\"serviceTags\":[\"onsite\"],\"cooperationMode\":\"direct\",\"ownerUnit\":\"采购支持组\",\"summary\":\"合成供应能力摘要\"}}}"
    }
  ],
  "structuredContent": {
    "status": 200,
    "data": {
      "supplier": {
        "id": "SUP-037",
        "code": "VND-1037",
        "name": "上海办公设备伙伴37",
        "category": "办公设备",
        "region": "华东",
        "serviceCity": "shanghai-pudong",
        "scenario": "routine",
        "purchaseType": "goods",
        "status": "ACTIVE",
        "riskLevel": "LOW",
        "registeredAt": "2025-05-20",
        "leadTimeDays": 5,
        "qualityScore": 4.8,
        "annualCapacity": 240,
        "supportsUrgent": true,
        "address": "上海市浦东新区合成路37号",
        "contactName": "合成联系人37",
        "contactPhone": "13800000037",
        "certifications": ["quality"],
        "serviceTags": ["onsite"],
        "cooperationMode": "direct",
        "ownerUnit": "采购支持组",
        "summary": "合成供应能力摘要"
      }
    }
  },
  "isError": false
}
```

## 13. 跨 Tool handoff 与自由组合

| 上游输出 | 下游输入 | 要求 |
| --- | --- | --- |
| T04 `data.optionSetId` | T05/T07 `purchaseTypeOptionSetId` | 场景同源 |
| T05 `data.requestId` | T07 `policyRequestId` | 场景与类型同源 |
| T06 `data.optionSetId` | T07 `serviceCityOptionSetId` | 省份同源 |
| T07 `data.items[*].id` | T08 `supplierId` | 只能使用用户或上下文明确选中的集合元素；格式合法且结果存在，禁止默认第一条 |

handoff 是推荐的数据来源，不是固定工作流。Agent 可以：

- 只列城市：T02（如需发现省份）→ T06；
- 只看政策：T01（如需发现场景）→ T04 → T05；
- 已有完整合法查询条件：直接 T07；
- 已知供应商 ID：直接 T08；
- 对同一查询翻页或排序：只重复 T07。

禁止把上述八项重新包进一个 `search_supplier_catalog` 大 Tool，或强制每次执行全部八项。

## 14. 人工验收清单

- `tools/list` 是否含 8 个精确 Tool，并为每个 Tool 返回非空 `title/description`；
- `inputSchema` 是否闭集、字段有类型/约束/description、required 正确；
- `outputSchema` 是否描述 `{status,data}`，且 normal/dry-run 都能验证；
- annotations 是否为只读、非破坏、幂等、闭域；
- `content[0].text` 与 `structuredContent` 是否表达同一结果；
- 每个 Tool 是否只调用自己的 Function；local 是否 0 HTTP，HTTP 是否最多 1 次；
- 参数/业务/API 错误是否为 `isError=true`，而不是假成功或静默空值；
- handoff 是否显式且校验同源；
- Agent 是否能执行最小调用，而不是退回页面级固定流程。
