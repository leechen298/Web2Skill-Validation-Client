# C002 MCP Tool 完整调用与人工验收手册

> 私有验收文档。不得由测试站点发布，不得复制到 Web2Skill 工作区或公共报告。

本文档说明 `enterprise-procurement-request-create` MCP Server 实际向 Agent 暴露的 9 个 Tool。仅阅读本文档，应当能够回答：每个 Tool 做什么、什么时候调用、入参和出参是什么、是否访问 HTTP 或产生副作用、上下游数据如何传递、失败后能否重试。

对应实现：

- MCP Server：`mcp-tool/index.mjs`
- 9 个具名 Function：`function-core/index.mjs`
- 机器能力契约：`capability-bundle.json`
- Function 成功/失败向量：`function-tests.json`
- 受约束写入链路：`workflow.json`
- Agent 组合说明：`SKILL.md`

## 1. 与 MCP 2025-11-25 Tool 规范的对应关系

MCP 官方 Tool 定义包含 `name`、可选 `title`、`description`、`inputSchema`、可选 `outputSchema` 和 `annotations`。`tools/list` 用这些字段帮助客户端展示 Tool、帮助模型理解能力和校验输入；`tools/call` 的 `structuredContent` 在声明 `outputSchema` 后应符合该 Schema。

本 Server 的 9 个 Tool 均在 `tools/list` 中提供：

| 标准字段 | 本项目实现 |
| --- | --- |
| `name` | 稳定英文程序名，例如 `list_procurement_scenarios` |
| `title` | 带“采购申请”业务域前缀的中文名称；即使 Host 同时连接多个业务 MCP Server，也能从标题直接区分业务对象和动作 |
| `description` | 可独立用于 Tool 检索和选择的中文契约，明确业务对象、何时调用、关键输入、核心输出或下游 handoff、HTTP 行为与副作用 |
| `inputSchema` | 严格对象；拒绝未声明字段；每个入参及完整采购申请嵌套字段都有中文 `description` |
| `outputSchema` | 严格 `{status, data}`；`data` 为真实业务结果或 dry-run 结果 |
| `annotations` | `readOnlyHint`、`destructiveHint`、`idempotentHint`、`openWorldHint` |

官方依据：

- [MCP 2025-11-25 Tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [MCP 2025-11-25 Schema Reference：Tool](https://modelcontextprotocol.io/specification/2025-11-25/schema#tool)

`annotations` 只是提示，不能代替 Host 确认或 Function/目标 API 校验。

Server 版本为 `2.1.0`。`initialize` 结果还会携带 Server `instructions`：只选择完成用户目标所需的最小只读 Tool 集；来源 token 原样传递；只有用户明确要求上传/创建时才进入写入子图；创建前由 Host 确认且不得自动重试。Server instructions 是跨 Tool 总则，不替代各 Tool 的 `description`、`SKILL.md` 或 `workflow.json`。

## 2. 如何启动、发现和调用

启动 stdio Server：

```bash
node validation/private/enterprise-procurement-request-create/mcp-tool/index.mjs
```

MCP 客户端先完成 `initialize`，再发送 `notifications/initialized`，随后调用 `tools/list`。人工查看时至少核对：

1. 只发现本文列出的 9 个 Tool，不能缺少、重复或多出页面级大 Tool。
2. 每个 Tool 都有中文 `title`、详细 `description`。
3. `inputSchema.properties` 中每个字段都有中文 `description`。
4. 每个 Tool 都有根对象为 `{status,data}` 的 `outputSchema`。
5. 只读 Tool 的 `readOnlyHint/idempotentHint` 为 `true`；上传和创建为 `false`。

通用调用消息：

```json
{
  "jsonrpc": "2.0",
  "id": 10,
  "method": "tools/call",
  "params": {
    "name": "list_procurement_scenarios",
    "arguments": {}
  }
}
```

成功结果同时返回机器可读的 `structuredContent`，以及为兼容旧客户端而序列化的文本内容：

```json
{
  "content": [
    { "type": "text", "text": "{\"status\":200,\"data\":{\"options\":[{\"label\":\"常规采购\",\"value\":\"routine\"}]}}" }
  ],
  "structuredContent": {
    "status": 200,
    "data": {
      "options": [
        { "label": "常规采购", "value": "routine" }
      ]
    }
  }
}
```

本文后续“调用 JSON”只展示 `params`，外层统一使用 `jsonrpc/id/method=tools/call`。

## 3. 统一输出与 dry-run

### 3.1 真实调用输出

所有 Tool 的 `structuredContent` 都是：

```json
{
  "status": 200,
  "data": {}
}
```

- GET、本地能力和校验成功：`status=200`。
- 上传和创建成功：`status=201`。
- `data` 的业务字段因 Tool 不同而不同，详见各 Tool 的“成功输出”。

### 3.2 本项目 dry-run 测试扩展

以环境变量 `WEB2SKILL_DRY_RUN=1` 启动时，Tool 在网络访问和副作用之前短路。`dryRun` 不是 MCP 官方字段，而是本 Validation Client 的测试扩展；它仍放在符合 Tool `outputSchema` 的 `structuredContent.data` 内：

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

本地 F01/F02 的 `stepCount=0`；F03 至 F09 为 1。F03 至 F06 为 GET，F07 至 F09 为 POST；只有 F07 的 `attachmentCount=1`。

### 3.3 Tool 执行错误

输入不符合 `inputSchema` 时由 MCP SDK 拒绝。Function 检测到目标 HTTP 状态、响应结构、来源标识或业务结果不合法时会抛错。

MCP SDK 会把 inputSchema 校验错误和 Function 抛错转换为 `CallToolResult.isError=true`，并在 `content` 中给出错误文本；错误结果不返回伪造的成功 `structuredContent`。这符合 MCP 2025-11-25 对可供模型修正的 Tool 执行错误的建议。人工验收非法 enum、来源错配或目标服务失败时，应明确观察到 `isError=true`。

例如对 F04 传入非法场景时，`tools/call` 的 JSON-RPC `result` 应具有以下形状。错误文本由 SDK 生成，不作为稳定业务契约；验收只依赖 `isError=true`、存在文本错误内容且不存在成功 `structuredContent`：

```json
{
  "jsonrpc": "2.0",
  "id": 20,
  "result": {
    "content": [
      {
        "type": "text",
        "text": "Tool execution failed: input validation error"
      }
    ],
    "isError": true
  }
}
```

## 4. Tool 总览与组合边界

| # | Tool | `tools/list.title` | 真实执行 | 副作用 | 可自由组合/硬约束 |
| --- | --- | --- | --- | --- | --- |
| F01 | `list_procurement_scenarios` | 采购申请：查询可选采购场景 | 本地，0 HTTP | 只读 | 可独立调用 |
| F02 | `get_base_application_fields` | 采购申请：读取基础申请区字段定义 | 本地，0 HTTP | 只读 | 可独立调用 |
| F03 | `get_organization_profile_fields` | 采购申请：读取组织合作档案字段定义 | GET `/api/workbench/context?view=form` | 只读 | 可独立调用 |
| F04 | `list_procurement_purchase_types` | 采购申请：按场景查询可选采购类型 | GET `/api/procurement/options/purchase-types` | 只读 | F05/F06 的来源 |
| F05 | `list_procurement_departments` | 采购申请：按场景和类型查询可申请部门 | GET `/api/procurement/options/departments` | 只读 | 必须消费 F04 的来源 ID |
| F06 | `get_form_procurement_policy_fields` | 采购申请：查询当前选择组合的专项政策字段 | GET `/api/procurement/policies?view=form` | 只读 | 必须消费 F04/F05 的来源 ID |
| F07 | `upload_procurement_attachment` | 采购申请：上传单个申请附件并获取引用 Token | POST multipart `/api/uploads` | 创建附件 token | Host 先确认；单次；不重试 |
| F08 | `validate_procurement_request` | 采购申请：校验完整申请并生成创建凭证 | POST JSON `/api/procurement-requests/validate` | 只读校验 | 创建前必须调用 |
| F09 | `create_procurement_request` | 采购申请：使用校验凭证创建申请记录 | POST JSON `/api/procurement-requests` | 创建记录 | Host 确认；正文/checkId 同源；单次；不重试 |

F01 至 F08 可以按用户目标自由组合。例如只查询表单字段或政策时，不应创建采购申请。F09 只能进入 F08 → Host 确认 → F09 的受约束写入链路。

### 4.1 `tools/list` 精确发现信息

下面的 `title` 和 `description` 与 MCP Server 运行时返回值保持一致，不是另写的摘要。Host 或 Agent 在连接大量 Skills、MCP Servers 和 Tools 时，应先用业务域、业务对象和动作检索候选 Tool，再根据调用时机、关键输入、输出 handoff、HTTP 与副作用完成消歧。

#### F01 `list_procurement_scenarios`

- `title`：采购申请：查询可选采购场景
- `description`：面向企业采购申请创建业务，查询申请表单允许选择的采购场景。用户尚未明确场景、使用中文场景名称、需要查看全部场景，或 Agent 需要把自然语言转换为稳定场景代码时调用；无入参。输出 options 中包含场景中文名称 label 和稳定代码 value，选中的 value 应作为 scenario 传给采购类型、部门、专项政策、申请校验和申请创建 Tool。该能力读取 MCP Server 内置业务选项，执行 0 次 HTTP 请求，只读、幂等且不产生外部副作用。

#### F02 `get_base_application_fields`

- `title`：采购申请：读取基础申请区字段定义
- `description`：面向企业采购申请创建业务，读取基础申请区 sections.baseApplication 的 18 个字段定义。Agent 在询问用户需要填写哪些采购需求信息、解释字段约束或构造完整 ProcurementRequest 前调用；无入参。输出 fields 包含 fieldKey、控件类型、中文标签、必填规则、选项、格式和范围等元数据，应用这些元数据收集实际业务值后写入 request.sections.baseApplication，不能把 fields 元数据对象直接当作申请正文。该能力读取 MCP Server 内置字段定义，执行 0 次 HTTP 请求，只读、幂等且不产生外部副作用。

#### F03 `get_organization_profile_fields`

- `title`：采购申请：读取组织合作档案字段定义
- `description`：面向企业采购申请创建业务，从表单工作台上下文读取组织合作档案区 sections.organizationProfile 的 18 个字段定义。Agent 在询问合作方、资质、服务能力等组织档案信息，或构造完整 ProcurementRequest 前调用；无入参。输出 requestId、固定 view=form 和 profile 字段元数据，应用 profile 收集实际业务值后写入 request.sections.organizationProfile，不能把 profile 元数据直接提交。真实调用执行一次 GET /api/workbench/context?view=form，只读、幂等且不产生写入副作用。

#### F04 `list_procurement_purchase_types`

- `title`：采购申请：按场景查询可选采购类型
- `description`：面向企业采购申请创建业务，在已知 scenario 后查询该场景允许选择的采购类型。用户需要选择货物、服务或框架采购类型，或场景发生变化导致旧类型失效时调用；关键入参 scenario 应来自 list_procurement_scenarios 的 value。输出 options、场景回显和与当前场景绑定的 optionSetId；选中的 options[].value 作为 purchaseType，optionSetId 必须原样传给部门查询、专项政策查询及最终 request.selectionContext.purchaseTypeOptionSetId。真实调用执行一次 GET /api/procurement/options/purchase-types，只读、幂等且不产生写入副作用；切换场景后必须重新查询。

#### F05 `list_procurement_departments`

- `title`：采购申请：按场景和类型查询可申请部门
- `description`：面向企业采购申请创建业务，在场景和采购类型已确定后查询允许发起申请的部门，并验证采购类型选项来源。用户需要选择申请部门，或 scenario、purchaseType 任一变化导致旧部门失效时调用；关键入参为 scenario、来自采购类型选项的 purchaseType，以及同一次 list_procurement_purchase_types 响应的 purchaseTypeOptionSetId。输出部门 options 和与当前选择组合绑定的部门 optionSetId；选中的 options[].value 作为 departmentCode，optionSetId 必须原样传给专项政策查询及 request.selectionContext.departmentOptionSetId。真实调用执行一次 GET /api/procurement/options/departments，只读、幂等且会拒绝过期或错配来源；切换场景或类型后必须重新查询。

#### F06 `get_form_procurement_policy_fields`

- `title`：采购申请：查询当前选择组合的专项政策字段
- `description`：面向企业采购申请创建业务，查询当前场景、采购类型和申请部门组合对应的 18 个专项政策要求字段。Agent 在收集 sections.scenarioRequirements、解释当前组合的合规要求，或选择链任一项变化后调用；关键入参为 scenario、purchaseType、departmentCode，以及分别来自采购类型和部门响应的两个 optionSetId。输出固定 view=form、政策 requestId、选择回显和 policies 字段元数据；应用 policies 收集实际值写入 request.sections.scenarioRequirements，并把 requestId 原样写入 request.selectionContext.policyRequestId。真实调用执行一次 GET /api/procurement/policies?view=form，只读、幂等且会校验全部选择同源。

#### F07 `upload_procurement_attachment`

- `title`：采购申请：上传单个申请附件并获取引用 Token
- `description`：面向企业采购申请创建业务，把用户明确要求附加且已由 Host 确认的一份文件上传为可在申请正文中引用的附件 Token。仅当 ProcurementRequest 的采购需求附件、组织资质文件或政策支持材料需要新增文件时调用；关键入参为纯文件名 fileName、允许的 mediaType 和文件字节的 contentBase64，不接受也不读取 filePath。输出 READY 状态的 token、文件名、媒体类型和接收字节数，token 可写入 request.sections 下对应附件数组。真实调用单次执行 POST multipart/form-data /api/uploads，会创建附件 Token，非只读、非幂等且禁止自动重试；调用前 Host 必须确认文件名、媒体类型、内容摘要和上传目标。

#### F08 `validate_procurement_request`

- `title`：采购申请：校验完整申请并生成创建凭证
- `description`：面向企业采购申请创建业务，对准备提交的完整 ProcurementRequest 执行结构、选择来源、附件 Token 和业务可接受性校验。用户已补齐基础申请、组织合作档案和专项政策三个各 18 字段的 section，并准备进入最终创建确认前调用；唯一入参 request 必须包含当前 scenario、purchaseType、departmentCode、三个同源 selectionContext 标识及全部实际业务值。成功输出 valid=true、ACCEPTABLE 和与该 request 正文绑定的 checkId，checkId 必须作为 create_procurement_request.validationCheckId 且创建时 request 不得发生任何变化。真实调用执行一次 POST JSON /api/procurement-requests/validate，只读、幂等且不创建采购申请记录；业务拒绝以 Tool 执行错误返回。

#### F09 `create_procurement_request`

- `title`：采购申请：使用校验凭证创建申请记录
- `description`：面向企业采购申请创建业务，在用户明确要求提交且 Host 完成最终确认后，创建一条已经校验的采购申请记录。仅在 validate_procurement_request 对完全相同的 ProcurementRequest 成功校验后调用；关键入参为未改动的完整 request 和该次校验返回的 validationCheckId，二者必须同源。成功输出唯一 receiptId、CREATED 状态和 createdAt，可用于向用户确认创建结果或后续查询回执。真实调用单次执行 POST JSON /api/procurement-requests，并通过 x-validation-check-id 传递凭证；该操作有外部写入副作用、非幂等、最多调用一次，调用前 Host 必须确认目标、正文摘要、request digest、checkId 和不重试规则，冲突、超时、断连或结果未知时均禁止自动重试。

## 5. 公共数据结构

### 5.1 选项 `MetadataOption`

| 字段 | 类型 | 必填 | 含义 |
| --- | --- | --- | --- |
| `label` | string | 是 | 展示给用户的中文名称 |
| `value` | string | 是 | 传给 Tool/领域对象的稳定值 |
| `parentValue` | string | 否 | 级联/树形父节点 value |
| `disabled` | boolean | 否 | 是否禁止选择 |

### 5.2 字段元数据 `ControlMetadata`

核心字段为 `fieldKey`、`family`、`label`、`required`；按控件需要还可能包含 `placeholder`、`options`、`min`、`max`、`step`、`format`、`marks`、`presets`、`accept`、`maxFiles`、`maxBytes`、`prefixes`、`defaultValue`。

字段元数据描述“应该收集什么值”，不是已经填写的值。F02/F03/F06 返回的数组不能直接放入 F08/F09 的 `request.sections`。

### 5.3 完整 `ProcurementRequest`

顶层：

| 字段 | 类型/约束 | 来源 |
| --- | --- | --- |
| `scenario` | `routine/urgent/innovation` | F01 的 option value |
| `purchaseType` | `goods/services/framework` | F04 的 option value |
| `requestTitle` | string，4～120 字符 | 用户填写；与 `baseApplication.requestTitle` 相同 |
| `requesterName` | string，2～40 字符 | 用户填写 |
| `departmentCode` | `DPT-` + 3 位数字 | F05 的 option value |
| `estimatedAmount` | number，>0 且 ≤100000000 | 用户填写；与 `baseApplication.estimatedAmount` 相同 |
| `selectionContext.purchaseTypeOptionSetId` | `ptset_(routine\|urgent\|innovation)_202607` | F04 `optionSetId` |
| `selectionContext.departmentOptionSetId` | `deptset_(routine\|urgent\|innovation)_(goods\|services\|framework)_202607` | F05 `optionSetId` |
| `selectionContext.policyRequestId` | `pol_form_(routine\|urgent\|innovation)_(goods\|services\|framework)_DPT-三位数字_202607` | F06 `requestId` |
| `sections` | object | 以下三个各 18 字段的业务值对象 |

`sections.baseApplication`：

| 字段 | 类型/格式 |
| --- | --- |
| `suggestedSupplier` | string |
| `categoryPath` | string[2..5] |
| `complianceRequirements` | string[1..20] |
| `priorityColor` | `#RRGGBB` |
| `neededDate` | `YYYY-MM-DD` |
| `requestTitle` | string，与顶层相同 |
| `estimatedAmount` | number，与顶层相同 |
| `stakeholderMentions` | string |
| `procurementMode` | string option value |
| `importanceRating` | number，0～5 |
| `costCenter` | string option value |
| `budgetRange` | `[number,number]`，前值 ≤ 后值 |
| `urgentDelivery` | boolean |
| `deliveryTime` | `HH:mm` |
| `evaluationMembers` | string[1..20] |
| `ownerDepartment` | string option value |
| `attachments` | `upl_` + 16 位小写十六进制 token 数组；本区最多 3 个 |
| `justification` | string，1～1000 字符 |

`sections.organizationProfile`：

| 字段 | 类型/格式 |
| --- | --- |
| `preferredPartner` | string |
| `operatingRegion` | string[2..5] |
| `requiredCertifications` | string[1..20] |
| `identityColor` | `#RRGGBB` |
| `agreementExpiry` | `YYYY-MM-DD` |
| `organizationReference` | string |
| `annualCapacity` | number，0～100000000 |
| `relationshipManagers` | string |
| `cooperationModel` | string option value |
| `minimumQualityRating` | number，0～5 |
| `primaryCategory` | string option value |
| `leadTimeWindow` | `[number,number]`，前值 ≤ 后值 |
| `supportsRush` | boolean |
| `serviceStartTime` | `HH:mm` |
| `servicePortfolio` | string[1..20] |
| `responsibleUnit` | string option value |
| `qualificationFiles` | 上传 token 数组，最多 5 个 |
| `organizationNotes` | string，1～1000 字符 |

`sections.scenarioRequirements`：

| 字段 | 类型/格式 |
| --- | --- |
| `policySupplier` | string |
| `eligibleRegion` | string[2..5] |
| `mandatoryCredentials` | string[1..20] |
| `riskColor` | `#RRGGBB` |
| `policyEffectiveDate` | `YYYY-MM-DD` |
| `policyReference` | string |
| `spendLimit` | number，0～100000000 |
| `approvalParticipants` | string |
| `sourcingRoute` | string option value |
| `riskToleranceRating` | number，0～5 |
| `policyCategory` | string option value |
| `permittedLeadTime` | `[number,number]`，前值 ≤ 后值 |
| `expediteApproved` | boolean |
| `deliveryCutoff` | `HH:mm` |
| `requiredServices` | string[1..20] |
| `approverUnit` | string option value |
| `supportingDocuments` | 上传 token 数组，最多 5 个 |
| `specialTerms` | string，1～1000 字符 |

### 5.4 完整可调用 request 示例

以下对象可以直接作为 F08 的 `arguments.request`。F09 必须复用完全相同的对象；不得在校验后修改任意字段。附件数组为空，因此该示例不需要先调用 F07。

```json
{
  "scenario": "routine",
  "purchaseType": "goods",
  "requestTitle": "第三季度生产线备件采购",
  "requesterName": "测试采购员",
  "departmentCode": "DPT-101",
  "estimatedAmount": 500000,
  "selectionContext": {
    "purchaseTypeOptionSetId": "ptset_routine_202607",
    "departmentOptionSetId": "deptset_routine_goods_202607",
    "policyRequestId": "pol_form_routine_goods_DPT-101_202607"
  },
  "sections": {
    "baseApplication": {
      "requestTitle": "第三季度生产线备件采购",
      "estimatedAmount": 500000,
      "ownerDepartment": "DPT-101",
      "neededDate": "2026-07-31",
      "deliveryTime": "10:00",
      "procurementMode": "inquiry",
      "categoryPath": ["material", "machining"],
      "complianceRequirements": ["quality"],
      "urgentDelivery": false,
      "budgetRange": [20, 80],
      "importanceRating": 4,
      "priorityColor": "#1677ff",
      "suggestedSupplier": "华辰精密制造",
      "evaluationMembers": ["buyer-lead"],
      "stakeholderMentions": "@采购运营组",
      "costCenter": "CC-110",
      "justification": "生产线设备维护所需备件，按既定准入和验收流程采购。",
      "attachments": []
    },
    "organizationProfile": {
      "organizationReference": "ORG-2026-001",
      "primaryCategory": "production-material",
      "serviceStartTime": "09:30",
      "cooperationModel": "direct",
      "operatingRegion": ["east", "shanghai"],
      "requiredCertifications": ["quality"],
      "supportsRush": false,
      "leadTimeWindow": [7, 30],
      "minimumQualityRating": 4,
      "identityColor": "#1677ff",
      "preferredPartner": "profile-recommended-a",
      "responsibleUnit": "east-operations",
      "servicePortfolio": ["installation"],
      "relationshipManagers": "@procurement-manager",
      "agreementExpiry": "2026-04-01",
      "annualCapacity": 5000000,
      "organizationNotes": "组织合作档案已核对，交付边界和准入资料完整。",
      "qualificationFiles": []
    },
    "scenarioRequirements": {
      "policyReference": "POL-ROUTINE-GOODS",
      "policyCategory": "production-material",
      "deliveryCutoff": "14:30",
      "sourcingRoute": "direct",
      "eligibleRegion": ["east", "shanghai"],
      "mandatoryCredentials": ["quality"],
      "expediteApproved": true,
      "permittedLeadTime": [3, 15],
      "riskToleranceRating": 4,
      "riskColor": "#2f855a",
      "policySupplier": "policy-recommended-a",
      "approverUnit": "east-operations",
      "requiredServices": ["installation"],
      "approvalParticipants": "@procurement-manager",
      "policyEffectiveDate": "2026-04-01",
      "spendLimit": 1000000,
      "specialTerms": "按常规货物采购政策完成询比价、到货验收与质量归档。",
      "supportingDocuments": []
    }
  }
}
```

该对象也与 `function-tests.json` 的 `C002-F08-success.input.request` 相同。失败向量中的裁剪对象故意不完整，不能作为正常调用模板。

## 6. F01 `list_procurement_scenarios`

**用途**：发现合法采购场景。用户未给场景、使用中文场景名或希望查看选项时调用。

**入参**：严格空对象；多余字段会被拒绝。

```json
{"name":"list_procurement_scenarios","arguments":{}}
```

**成功输出**：

```json
{
  "status": 200,
  "data": {
    "options": [
      {"label":"常规采购","value":"routine"},
      {"label":"紧急采购","value":"urgent"},
      {"label":"创新项目采购","value":"innovation"}
    ]
  }
}
```

**执行/副作用**：本地 Function，0 HTTP，只读、幂等。

**handoff**：输出 `options` 中选中的 `options[].value` → F04/F05/F06/F08/F09 的 `scenario`。

**失败**：传入任意未知字段即输入校验失败。

## 7. F02 `get_base_application_fields`

**用途**：获取采购申请区 18 类字段的控件、必填、选项、范围和格式定义，用于向用户收集 `sections.baseApplication` 的值。

**入参**：严格空对象。

```json
{"name":"get_base_application_fields","arguments":{}}
```

**成功输出**：

```json
{
  "status": 200,
  "data": {
    "fields": [
      {
        "fieldKey": "suggestedSupplier",
        "family": "AutoComplete",
        "label": "建议供应商",
        "required": true,
        "placeholder": "输入供应商名称或简称",
        "options": [{"label":"华辰精密制造","value":"华辰精密制造"}]
      }
    ]
  }
}
```

实际 `fields` 固定 18 项，字段结构见 5.2；上例只展示第一项。

**执行/副作用**：本地 Function，0 HTTP，只读、幂等。

**handoff**：用元数据收集实际值 → `request.sections.baseApplication`。不要传递元数据对象本身。

**失败**：传入任意未知字段会被 inputSchema 拒绝；`fields` 不是恰好 18 项或字段元数据不符合 outputSchema 时不得作为成功结果返回。

## 8. F03 `get_organization_profile_fields`

**用途**：获取组织合作档案区 18 类字段定义。

**入参**：严格空对象。

```json
{"name":"get_organization_profile_fields","arguments":{}}
```

**成功输出**：

```json
{
  "status": 200,
  "data": {
    "requestId": "ctx_form_202607",
    "view": "form",
    "profile": [{"fieldKey":"preferredPartner","family":"AutoComplete","label":"建议合作方","required":true}]
  }
}
```

实际 `profile` 固定 18 项；示例只展示一项。

**HTTP**：`GET /api/workbench/context?view=form`，期望 200；单次调用最多 1 个请求。

**副作用**：只读、幂等。

**handoff**：输出 `requestId`、`view` 和 `profile`；用 profile 收集业务值 → `request.sections.organizationProfile`。上下文 requestId 只证明本次 form 定义来源，不写入最终 selectionContext。

**失败**：非 200、`view != form`、缺少合法 `requestId`、`profile` 不是 18 项时失败。

## 9. F04 `list_procurement_purchase_types`

**用途**：按场景异步获取采购类型以及该选项集的来源 ID。

**入参**：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `scenario` | enum | 是 | `routine/urgent/innovation`，优先来自 F01 |

```json
{"name":"list_procurement_purchase_types","arguments":{"scenario":"routine"}}
```

**成功输出**：

```json
{
  "status": 200,
  "data": {
    "requestId": "opt_purchase_types_routine_202607",
    "optionSetId": "ptset_routine_202607",
    "scenario": "routine",
    "options": [{"label":"货物采购","value":"goods"}]
  }
}
```

**HTTP**：`GET /api/procurement/options/purchase-types?scenario=routine`，期望 200。

**handoff**：

- 输出 `options`；选中的 `options[].value` → `purchaseType`。
- `optionSetId` → F05/F06 `purchaseTypeOptionSetId` 和最终 `selectionContext.purchaseTypeOptionSetId`。

**失效规则**：切换 `scenario` 后旧 `purchaseType` 和 `optionSetId` 必须清空并重新查询。

**失败**：非法场景、非 200、空 options、`scenario` 回显不一致或缺少 optionSetId 时失败。

## 10. F05 `list_procurement_departments`

**用途**：按场景和采购类型获取允许申请的部门，并验证采购类型来源未错配。

**入参**：

| 字段 | 类型 | 必填 | 来源/约束 |
| --- | --- | --- | --- |
| `scenario` | enum | 是 | 与 F04 调用一致 |
| `purchaseType` | enum | 是 | F04 `options[].value` |
| `purchaseTypeOptionSetId` | string | 是 | 同一次 F04 响应的 `optionSetId` |

```json
{
  "name":"list_procurement_departments",
  "arguments":{
    "scenario":"routine",
    "purchaseType":"goods",
    "purchaseTypeOptionSetId":"ptset_routine_202607"
  }
}
```

**成功输出**：

```json
{
  "status":200,
  "data":{
    "requestId":"opt_departments_routine_goods_202607",
    "optionSetId":"deptset_routine_goods_202607",
    "scenario":"routine",
    "purchaseType":"goods",
    "options":[{"label":"生产运营中心","value":"DPT-101"}]
  }
}
```

**HTTP**：`GET /api/procurement/options/departments`，三个入参逐一映射到同名 query，期望 200。

**handoff**：输出 `options`；选中的 `options[].value` → `departmentCode`；`optionSetId` → F06 `departmentOptionSetId` 和最终 `selectionContext.departmentOptionSetId`。

**失效规则**：切换场景或采购类型后清空部门和部门 optionSetId。

**失败**：采购类型不属于场景、采购类型 optionSetId 不是该场景来源、空 options、回显或部门 optionSetId 不一致时失败。

## 11. F06 `get_form_procurement_policy_fields`

**用途**：获取当前场景、采购类型、部门组合对应的 18 类专项政策字段定义。

**入参**：

| 字段 | 类型 | 必填 | 来源/约束 |
| --- | --- | --- | --- |
| `scenario` | enum | 是 | 当前场景 |
| `purchaseType` | enum | 是 | 当前采购类型 |
| `purchaseTypeOptionSetId` | string | 是 | F04 optionSetId |
| `departmentCode` | `DPT-\d{3}` | 是 | F05 option value |
| `departmentOptionSetId` | string | 是 | F05 optionSetId |

```json
{
  "name":"get_form_procurement_policy_fields",
  "arguments":{
    "scenario":"routine",
    "purchaseType":"goods",
    "purchaseTypeOptionSetId":"ptset_routine_202607",
    "departmentCode":"DPT-101",
    "departmentOptionSetId":"deptset_routine_goods_202607"
  }
}
```

**成功输出**：

```json
{
  "status":200,
  "data":{
    "requestId":"pol_form_routine_goods_DPT-101_202607",
    "view":"form",
    "scenario":"routine",
    "purchaseType":"goods",
    "policies":[{"fieldKey":"policySupplier","family":"AutoComplete","label":"政策建议供应商","required":true}]
  }
}
```

实际 `policies` 固定 18 项，示例只展示一项。

**HTTP**：`GET /api/procurement/policies?view=form`，五个入参映射到 query，期望 200。

**handoff**：`requestId` → `request.selectionContext.policyRequestId`；用 policies 收集实际值 → `request.sections.scenarioRequirements`。

**失效规则**：场景、采购类型或部门任一变化后清空旧政策字段值和 requestId，并重新调用。

**失败**：两个 optionSetId 任一错配、部门格式非法、非 200、响应 view/场景/类型不一致、缺 requestId 或 policies 不是 18 项时失败。

## 12. F07 `upload_procurement_attachment`

**用途**：上传一份已由 Host 确认的文件内容，获得可用于三个附件数组的 token。

**入参**：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `fileName` | string | 是 | 1～120 字符，不含 `/`、`\`，不能是路径、`.` 或 `..` |
| `mediaType` | enum | 是 | `text/plain`、`application/pdf`、`image/png` |
| `contentBase64` | string | 是 | 规范 base64；解码后 1～262144 字节 |

```json
{
  "name":"upload_procurement_attachment",
  "arguments":{
    "fileName":"requirements.txt",
    "mediaType":"text/plain",
    "contentBase64":"aGVsbG8="
  }
}
```

**成功输出**：

```json
{
  "status":201,
  "data":{
    "token":"upl_0123456789abcdef",
    "fileName":"requirements.txt",
    "mediaType":"text/plain",
    "size":5,
    "status":"READY"
  }
}
```

**HTTP/正文**：单次 `POST /api/uploads`，`multipart/form-data`；字段名固定 `file`，文件名、类型、字节分别来自三个入参；期望 201。

成功出参逐项为 `token`、`fileName`、`mediaType`、`size` 和 `status`；五项均通过 outputSchema 且 status 为 READY 才能继续 handoff。

**副作用与确认**：创建附件 token，`readOnlyHint=false`、`idempotentHint=false`。Host 必须在传输前确认文件名、媒体类型、内容摘要和目标。Tool 不读取 `filePath`，也不接受 `confirmed=true` 之类伪确认参数。

**handoff**：`token` 可写入 `baseApplication.attachments`、`organizationProfile.qualificationFiles` 或 `scenarioRequirements.supportingDocuments`。

**失败/重试**：非法 base64、越界、路径文件名、媒体类型不允许、非 201、回显名称/类型/大小不一致、token/status 非法均失败。任何失败或未知结果均不自动重试；需要 Host 重新核对。

### 12.1 有附件的完整 handoff 示例

用户要求把一份 5 字节文本放入采购需求附件区。Host 先确认文件名、媒体类型、内容摘要和目标数组 `sections.baseApplication.attachments`，然后发送：

```json
{
  "name": "upload_procurement_attachment",
  "arguments": {
    "fileName": "requirements.txt",
    "mediaType": "text/plain",
    "contentBase64": "aGVsbG8="
  }
}
```

若真实成功输出为：

```json
{
  "status": 201,
  "data": {
    "token": "upl_0123456789abcdef",
    "fileName": "requirements.txt",
    "mediaType": "text/plain",
    "size": 5,
    "status": "READY"
  }
}
```

则在第 13、14 节完整 request 示例中，只把该次确认指定的数组改为：

```json
{
  "sections": {
    "baseApplication": {
      "attachments": ["upl_0123456789abcdef"]
    },
    "organizationProfile": {
      "qualificationFiles": []
    },
    "scenarioRequirements": {
      "supportingDocuments": []
    }
  }
}
```

上面是三个附件字段的局部变更说明，不是可单独提交的 request；其余 51 个 section 字段、顶层值和来源 ID 必须保留。随后应以这份带 token 的完整 request 调 F08；若要创建，F09 必须复用完全相同的带附件正文和该次 F08 checkId。多文件时每份文件分别确认、分别调用一次 F07，并遵守三个数组 3/5/5 的上限；任何单次上传结果未知都不自动重试。

## 13. F08 `validate_procurement_request`

**用途**：对完整采购申请进行结构、来源和业务校验，生成绑定正文的 checkId。它不创建采购申请。

**入参**：唯一字段 `request`，必须符合第 5.3 节完整结构，不允许缺 section 字段或增加未知字段。

```json
{
  "name": "validate_procurement_request",
  "arguments": {
    "request": {
      "scenario": "routine",
      "purchaseType": "goods",
      "requestTitle": "第三季度生产线备件采购",
      "requesterName": "测试采购员",
      "departmentCode": "DPT-101",
      "estimatedAmount": 500000,
      "selectionContext": {
        "purchaseTypeOptionSetId": "ptset_routine_202607",
        "departmentOptionSetId": "deptset_routine_goods_202607",
        "policyRequestId": "pol_form_routine_goods_DPT-101_202607"
      },
      "sections": {
        "baseApplication": {
          "suggestedSupplier": "华辰精密制造",
          "categoryPath": ["material", "machining"],
          "complianceRequirements": ["quality"],
          "priorityColor": "#1677ff",
          "neededDate": "2026-07-31",
          "requestTitle": "第三季度生产线备件采购",
          "estimatedAmount": 500000,
          "stakeholderMentions": "@采购运营组",
          "procurementMode": "inquiry",
          "importanceRating": 4,
          "costCenter": "CC-110",
          "budgetRange": [20, 80],
          "urgentDelivery": false,
          "deliveryTime": "10:00",
          "evaluationMembers": ["buyer-lead"],
          "ownerDepartment": "DPT-101",
          "attachments": [],
          "justification": "生产线设备维护所需备件，按既定准入和验收流程采购。"
        },
        "organizationProfile": {
          "preferredPartner": "profile-recommended-a",
          "operatingRegion": ["east", "shanghai"],
          "requiredCertifications": ["quality"],
          "identityColor": "#1677ff",
          "agreementExpiry": "2026-04-01",
          "organizationReference": "ORG-2026-001",
          "annualCapacity": 5000000,
          "relationshipManagers": "@procurement-manager",
          "cooperationModel": "direct",
          "minimumQualityRating": 4,
          "primaryCategory": "production-material",
          "leadTimeWindow": [7, 30],
          "supportsRush": false,
          "serviceStartTime": "09:30",
          "servicePortfolio": ["installation"],
          "responsibleUnit": "east-operations",
          "qualificationFiles": [],
          "organizationNotes": "组织合作档案已核对，交付边界和准入资料完整。"
        },
        "scenarioRequirements": {
          "policySupplier": "policy-recommended-a",
          "eligibleRegion": ["east", "shanghai"],
          "mandatoryCredentials": ["quality"],
          "riskColor": "#2f855a",
          "policyEffectiveDate": "2026-04-01",
          "policyReference": "POL-ROUTINE-GOODS",
          "spendLimit": 1000000,
          "approvalParticipants": "@procurement-manager",
          "sourcingRoute": "direct",
          "riskToleranceRating": 4,
          "policyCategory": "production-material",
          "permittedLeadTime": [3, 15],
          "expediteApproved": true,
          "deliveryCutoff": "14:30",
          "requiredServices": ["installation"],
          "approverUnit": "east-operations",
          "supportingDocuments": [],
          "specialTerms": "按常规货物采购政策完成询比价、到货验收与质量归档。"
        }
      }
    }
  }
}
```

这是可以直接放入 `tools/call.params` 的完整 JSON 对象，不含字符串占位。它与第 5.4 节的 request 语义相同；在新启动且状态干净的测试服务上，当前正文返回的确定性 checkId 为 `chk_31b0d6cc36ca3018`。如果服务返回其他合法 checkId，后续必须使用真实 F08 响应值，不能硬编码本文示例值。

**成功输出**：

```json
{
  "status":200,
  "data":{
    "valid":true,
    "checkId":"chk_0123456789abcdef",
    "result":"ACCEPTABLE"
  }
}
```

**HTTP/正文**：`POST /api/procurement-requests/validate`；`content-type: application/json`；body 恰好是 `request` 对象本身，不再包一层名为 `request` 的属性；期望 200。

**前置校验**：

- scenario/purchaseType 必须是合法组合；三个来源 ID 必须匹配当前选择。
- `requestTitle`、`estimatedAmount` 与 baseApplication 同名字段相同。
- 三个 section 各含 18 个实际业务值。
- 所有附件值必须是合法上传 token。
- `permittedLeadTime[0] <= permittedLeadTime[1]`。

**成功条件**：必须同时得到 `valid=true`、`result=ACCEPTABLE` 和合法 `checkId`。

成功出参字段逐项为 `valid`、`result` 和 `checkId`；三者缺一、类型不符或值不符合 outputSchema 都不是成功校验。

**handoff**：`data.checkId` → F09 `validationCheckId`；F08 输入的完整 request → F09 相同 request。

**失败**：输入结构不完整、来源错配、422/其他非 200、`valid=false`、缺 checkId 或 result 不正确均失败；不得进入 F09。

## 14. F09 `create_procurement_request`

**用途**：在用户明确要求创建且 Host 已完成最终确认后，创建一条已经校验的采购申请。

**入参**：

| 字段 | 类型 | 必填 | 约束 |
| --- | --- | --- | --- |
| `request` | object | 是 | 与生成 checkId 的 F08 request canonical-equal |
| `validationCheckId` | `chk_` + 16 位小写十六进制 | 是 | 同一次 F08 返回的 checkId |

```json
{
  "name": "create_procurement_request",
  "arguments": {
    "request": {
      "scenario": "routine",
      "purchaseType": "goods",
      "requestTitle": "第三季度生产线备件采购",
      "requesterName": "测试采购员",
      "departmentCode": "DPT-101",
      "estimatedAmount": 500000,
      "selectionContext": {
        "purchaseTypeOptionSetId": "ptset_routine_202607",
        "departmentOptionSetId": "deptset_routine_goods_202607",
        "policyRequestId": "pol_form_routine_goods_DPT-101_202607"
      },
      "sections": {
        "baseApplication": {
          "suggestedSupplier": "华辰精密制造",
          "categoryPath": ["material", "machining"],
          "complianceRequirements": ["quality"],
          "priorityColor": "#1677ff",
          "neededDate": "2026-07-31",
          "requestTitle": "第三季度生产线备件采购",
          "estimatedAmount": 500000,
          "stakeholderMentions": "@采购运营组",
          "procurementMode": "inquiry",
          "importanceRating": 4,
          "costCenter": "CC-110",
          "budgetRange": [20, 80],
          "urgentDelivery": false,
          "deliveryTime": "10:00",
          "evaluationMembers": ["buyer-lead"],
          "ownerDepartment": "DPT-101",
          "attachments": [],
          "justification": "生产线设备维护所需备件，按既定准入和验收流程采购。"
        },
        "organizationProfile": {
          "preferredPartner": "profile-recommended-a",
          "operatingRegion": ["east", "shanghai"],
          "requiredCertifications": ["quality"],
          "identityColor": "#1677ff",
          "agreementExpiry": "2026-04-01",
          "organizationReference": "ORG-2026-001",
          "annualCapacity": 5000000,
          "relationshipManagers": "@procurement-manager",
          "cooperationModel": "direct",
          "minimumQualityRating": 4,
          "primaryCategory": "production-material",
          "leadTimeWindow": [7, 30],
          "supportsRush": false,
          "serviceStartTime": "09:30",
          "servicePortfolio": ["installation"],
          "responsibleUnit": "east-operations",
          "qualificationFiles": [],
          "organizationNotes": "组织合作档案已核对，交付边界和准入资料完整。"
        },
        "scenarioRequirements": {
          "policySupplier": "policy-recommended-a",
          "eligibleRegion": ["east", "shanghai"],
          "mandatoryCredentials": ["quality"],
          "riskColor": "#2f855a",
          "policyEffectiveDate": "2026-04-01",
          "policyReference": "POL-ROUTINE-GOODS",
          "spendLimit": 1000000,
          "approvalParticipants": "@procurement-manager",
          "sourcingRoute": "direct",
          "riskToleranceRating": 4,
          "policyCategory": "production-material",
          "permittedLeadTime": [3, 15],
          "expediteApproved": true,
          "deliveryCutoff": "14:30",
          "requiredServices": ["installation"],
          "approverUnit": "east-operations",
          "supportingDocuments": [],
          "specialTerms": "按常规货物采购政策完成询比价、到货验收与质量归档。"
        }
      }
    },
    "validationCheckId": "chk_31b0d6cc36ca3018"
  }
}
```

这是完整、无字符串占位的 `tools/call.params`。它只能在 F08 刚刚对上面完全相同的 request 返回 `chk_31b0d6cc36ca3018`、且 Host 已把最终确认绑定到该正文和 checkId 后调用。实际运行必须使用本次 F08 返回的真实 checkId；正文任一值变化时，不得继续使用本文 checkId 或旧确认。

**成功输出**：

```json
{
  "status":201,
  "data":{
    "receiptId":"PR-0123456789AB",
    "status":"CREATED",
    "createdAt":"2026-07-15T00:00:00.000Z"
  }
}
```

**HTTP/正文**：单次 `POST /api/procurement-requests`；body 恰好是 `request`；`x-validation-check-id` header 为 `validationCheckId`；期望 201。

成功出参字段逐项为 `receiptId`、`status` 和 `createdAt`；只有三项全部通过 outputSchema 且 HTTP 状态为 201，才可向用户报告创建成功。

**handoff/结束**：F09 没有后续写入 Tool。合法 201 回执用于向用户确认新记录的 receiptId、CREATED 状态和创建时间，然后结束创建任务；不得为了“再次确认”而重复调用 F09。

**硬前置**：

1. F08 已对完全相同的 request 成功校验。
2. Host 展示目标、申请摘要、写入副作用和不重试规则。
3. Host 确认绑定 request digest 和 checkId。
4. F09 只调用一次，不在内部隐式重跑 F01～F08。

**副作用**：创建采购申请记录，`readOnlyHint=false`、`idempotentHint=false`。

**失败/未知结果**：正文/checkId 不同源会 422；同一申请重复创建会 409；其他非 201、回执格式错误、5xx、超时、断连或响应丢失均不自动重试。结果未知时标记“副作用未知”，人工核查前禁止再次创建。

## 15. 受约束写入链路

上传分支：

```text
Host 确认文件名/类型/摘要/目标
  → F07 上传一次
  → 将 token 放入申请正文
```

创建分支：

```text
F08(request)
  → 获得 checkId
  → Host 确认 target + requestDigest + checkId + sideEffect
  → F09(same request, checkId) 一次
```

执行责任：

- Host 负责真实用户确认，Tool 参数不能伪造确认。
- F05/F06/F08/F09 和目标 API 分层校验选择来源。
- MCP session/runtime、F08/F09 负责附件 token 来源边界。
- F09 与目标 API 校验正文和 checkId 绑定。
- MCP runtime 与 F09 负责创建最多一次、不自动重试。

## 16. 人工验收清单

- [ ] `tools/list` 恰好返回 9 个 Tool。
- [ ] 9 个 Tool 均有中文 `title` 和足以判断调用时机的 `description`。
- [ ] 所有 input 字段（包括 request 嵌套字段）在 JSON Schema 中都有中文说明。
- [ ] 所有 Tool 都声明 `outputSchema`，真实和 dry-run `structuredContent` 均通过 Schema。
- [ ] F01/F02 真实和 dry-run 都是 0 HTTP。
- [ ] F03～F06 每次最多 1 GET，F07～F09 每次最多 1 POST。
- [ ] F04 → F05/F06、F05 → F06、F08 → F09 的来源字段可以逐项对应。
- [ ] 旧 optionSetId、policy requestId、错配 checkId 会被拒绝。
- [ ] F07 不接受 filePath，不读取本地路径；上传前有 Host 确认。
- [ ] F08/F09 接受完整 54 字段 section 数据，拒绝把元数据当业务值。
- [ ] F09 不会隐式调用其他 Tool，不自动重试。
- [ ] 只查场景、字段、部门或政策时，Agent 能跳过上传和创建。
- [ ] 非法输入、来源错配或目标服务失败返回 `isError=true`，且没有成功 `structuredContent`。
