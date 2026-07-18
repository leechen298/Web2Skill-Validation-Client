---
name: "procurement-request"
description: "指导 Agent 按用户目标最小化组合九个采购申请 MCP Tool，完整构造三组共五十四字段的申请正文，并在文件确认、同源校验和最终确认后安全创建记录"
---

# 采购申请填写、校验与创建

> 私有验收 Skill。不得复制到 Web2Skill 工作区或公共报告。本文是 Agent 的指导型操作手册；Tool 的协议级 Schema、HTTP 和错误契约见 `MCP.zh-CN.md`，真正不可跳过的写入约束见 `workflow.json`。

## 1. 目标、适用范围与边界

适用于以下用户目标：了解页面与字段、查询当前可选场景/类型/部门、查询专项政策、协助填写草稿、上传用户已经选择并确认的附件、只校验一份完整申请，以及在用户明确要求后创建采购申请。

本 Skill 默认是指导性的。Agent 应根据已知信息选择最少的只读 Tool，可以跳过不需要的发现步骤，也可以只使用其中一个 Tool。只有附件传输和正式创建进入受约束子图。

不属于本 Skill 的目标：搜索供应商目录、读取供应商详情、修改/审批/删除已经创建的申请、代替用户决定业务值、读取任意本机路径、伪造来源 ID/附件 token/checkId，或把 `dry-run` 当成真实上传、校验或创建。

## 2. 状态与交接

页面包含三个业务 section，每个 section 恰好 18 个字段，共 54 个 section 字段；此外还有 6 个顶层业务字段、3 个 `selectionContext` 来源字段和 `sections` 容器。字段元数据只说明“应该收集什么”，不能直接作为实际业务值提交。

推荐把当前会话理解为以下状态；这不是要求每次从第一步开始：

```text
DISCOVERY
  → DRAFT
  → ATTACHMENTS_READY（无附件时跳过）
  → VALIDATED
  → AWAITING_CONFIRMATION（仅创建）
  → CREATED | OUTCOME_UNKNOWN
```

- `DISCOVERY`：只有字段定义、选项和来源 ID。
- `DRAFT`：已经形成实际业务值，但尚未保证完整或可接受。
- `ATTACHMENTS_READY`：所有需要的文件分别确认、上传，并把 READY token 放到正确数组。
- `VALIDATED`：F08 对某个确定的完整 request 返回了绑定正文的 `checkId`。
- `AWAITING_CONFIRMATION`：Host 正在向用户展示目标、摘要、副作用、不重试规则和本次正文标识。
- `CREATED`：只以 F09 合法 201 回执为准。
- `OUTCOME_UNKNOWN`：非幂等操作超时、断连或响应丢失；人工核查前禁止重试或宣称失败。

任何影响 request 的修改都会让旧 `checkId` 和旧确认失效，必须重新调用 F08 并重新确认。

必须保存并核对以下 Tool 间交接，不能根据字符串规律猜测：

- F04 `optionSetId` → F05 `purchaseTypeOptionSetId`。
- F04 `optionSetId` → F06 `purchaseTypeOptionSetId`。
- F05 `optionSetId` → F06 `departmentOptionSetId`。
- F08 `checkId` → F09 `validationCheckId`。

上游场景、类型、部门或正文变化时，下游值、来源 ID、checkId 和确认均失效或作废；按最小范围清空后重新获取。

## 3. 能力目录

### F01 `list_procurement_scenarios`

适用/调用时机：用户未给稳定场景代码、只给中文名称或要求查看全部场景。输入为无入参的严格空对象 `{}`。输出 `options`，其中 value 交接为后续 `scenario`；可以直接回答场景问题并结束任务。已有明确且合法的场景时跳过，不要为创建固定跑一遍。该能力只读、本地执行且无外部写入。

### F02 `get_base_application_fields`

适用/调用时机：需要解释或收集基础申请区 18 字段。输入为无入参空对象 `{}`。输出 `fields` 是字段、控件、选项和约束元数据，交接给 Agent 用于询问实际业务值；不能把 fields 本身提交。已持有当前完整定义且用户没有询问字段时跳过。该能力只读、本地执行，可以独立回答后结束任务。

### F03 `get_organization_profile_fields`

适用/调用时机：需要解释或收集组织合作档案区 18 字段。输入为无入参空对象 `{}`。输出 `requestId`、`view` 和 `profile`；profile 交接为收集规则，而上下文 requestId 不进入申请来源字段。已有当前定义时无需重复调用。该能力只读，执行一次 GET，可以直接回答组织字段问题并结束任务。

### F04 `list_procurement_purchase_types`

适用/调用时机：已知场景，需要当前可选采购类型或场景变化后刷新类型。必填输入 `scenario` 来自用户合法代码或 F01。输出 `options` 和 `optionSetId`；选中 value 交接为 purchaseType，optionSetId 传给 F05/F06 和最终 request。已有同一场景未失效的类型与来源 ID 时跳过。该能力只读，不能用旧场景结果继续。

### F05 `list_procurement_departments`

适用/调用时机：已确定场景和采购类型，需要允许申请的部门。必填输入 `scenario`、`purchaseType`、`purchaseTypeOptionSetId`，后两项来自同一次 F04。输出 `options` 和 `optionSetId`；部门 value 交接为 departmentCode，optionSetId 传给 F06 和 request。已有同源未失效部门时跳过。该能力只读，来源错配时停止而不是猜测。

### F06 `get_form_procurement_policy_fields`

适用/调用时机：需要当前选择组合的专项政策字段，或上游选择变化后刷新政策。必填输入 `scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`departmentCode`、`departmentOptionSetId`，两个来源 ID 必须来自 F04/F05。输出 `requestId` 和 `policies`；requestId 交接为 policyRequestId，policies 只用于收集实际值。只问前两组字段时跳过。该能力只读。

### F07 `upload_procurement_attachment`

适用/调用时机：某个附件数组需要新增一份用户已选择且 Host 已确认的文件。必填输入 `fileName`、`mediaType`、`contentBase64`；不接受路径。输出 `token`、`fileName`、`mediaType`、`size`、`status`，READY token 交接到确认指定的一个附件数组。没有附件或已有合法 token 时跳过。该能力会上传并创建 token，非幂等，结果未知时停止且不得自动重试。

### F08 `validate_procurement_request`

适用/调用时机：用户要求检查完整申请，或准备进入最终创建确认。唯一必填输入 `request` 必须包含顶层、来源字段及三个各 18 字段的 section。输出 `valid`、`result`、`checkId`；只校验时直接回答“尚未创建”并结束任务，创建时把原 request 与 checkId 交接给 F09。未形成完整正文时跳过。该能力只读校验，不创建记录。

### F09 `create_procurement_request`

适用/调用时机：用户明确要求创建、F08 成功且 Host 对本次正文完成最终确认。必填输入 `request` 和 `validationCheckId`，request 必须与 F08 canonical-equal，checkId 必须来自同次 F08。输出 `receiptId`、`status`、`createdAt`，只有合法 201 才回答创建成功。只校验、未确认、正文已变或结果未知时跳过并停止。该能力会创建正式记录，非幂等且禁止自动重试。

汇总表：

| # | Tool | 何时调用 | 输入来源 | 输出交接 | 何时跳过 |
| --- | --- | --- | --- | --- | --- |
| F01 | `list_procurement_scenarios` | 用户未给稳定场景代码、只给中文名称或想看全部场景 | 无入参 | `options[].value` → `scenario` | 已有明确且合法的 `scenario` |
| F02 | `get_base_application_fields` | 需要解释或收集 `baseApplication` 18 字段 | 无入参 | `fields` 仅作为收集规则 | 已持有当前完整字段定义且用户未要求查看 |
| F03 | `get_organization_profile_fields` | 需要解释或收集 `organizationProfile` 18 字段 | 无入参 | `profile` 仅作为收集规则；上下文 `requestId` 不进入 request | 已持有当前完整字段定义且用户未要求查看 |
| F04 | `list_procurement_purchase_types` | 已知场景，需要当前可用采购类型或刷新失效类型 | `scenario` 来自用户或 F01 | `options[].value` → `purchaseType`；`optionSetId` → F05/F06/request | 已有同一场景下未失效的类型和来源 ID |
| F05 | `list_procurement_departments` | 已知场景与类型，需要可申请部门 | `scenario`；F04 的 `purchaseType` 与同次 `optionSetId` | `options[].value` → `departmentCode`；`optionSetId` → F06/request | 已有同一场景/类型下未失效的部门和来源 ID |
| F06 | `get_form_procurement_policy_fields` | 需要专项要求字段、政策来源 ID，或选择链发生变化 | 当前场景/类型/部门；F04/F05 两个来源 ID | `policies` 仅作为收集规则；`requestId` → `policyRequestId` | 用户只问前两个 section，且不校验/创建 |
| F07 | `upload_procurement_attachment` | 某个附件数组需要新增一份已确认文件 | Host 已确认的 `fileName`、`mediaType`、`contentBase64` | READY `token` → 指定附件数组 | 没有附件，或已有有效上传 token |
| F08 | `validate_procurement_request` | 用户要求检查完整申请，或准备最终创建 | 完整且当前的 `request` | `checkId` 与原 request 绑定；只校验时到此结束 | 用户只问字段/选项/政策，尚未形成完整 request |
| F09 | `create_procurement_request` | 用户明确要求创建，F08 成功且 Host 已完成本次最终确认 | 与 F08 完全相同的 `request`；同次 `checkId` | 合法 201 `receiptId/status/createdAt` | 只校验、未确认、正文已改、checkId 不同源或结果未知 |

F02 与 F03 互不依赖，可以并行；F04、F05、F06 是一条有来源证明的级联链。F07 每次只处理一份文件。F08 不会创建记录。F09 不会替 Agent 隐式执行 F01～F08。

## 4. 意图路由和最小调用集合

| 用户目标/已有上下文 | 最小 Tool 计划 |
| --- | --- |
| “有哪些采购场景？” | F01 |
| “基础申请区要填什么？” | F02 |
| “组织合作档案要填什么？” | F03 |
| 已有 `scenario`，询问可用采购类型 | F04 |
| 已有合法 `scenario/purchaseType/purchaseTypeOptionSetId`，询问部门 | F05 |
| 已有完整选择链和两个 optionSetId，询问政策字段 | F06 |
| 已有一份用户确认文件，只要附件 token | Host 文件确认 → F07 |
| 已有完整 request，只想校验 | F08 后停止 |
| 已有完整 request，明确要求创建 | F08 → Host 最终确认 → F09 一次 |
| 缺少字段定义但已有有效选择链 | 只补调用 F02/F03/F06 中缺少的部分 |
| 已有全部合法值和来源 ID | 不重复调用 F01～F06；按目标直接 F08 或 F08→确认→F09 |

“最小调用”不允许跳过必要的数据来源：缺少 optionSetId 时不能猜测；缺少完整正文时不能调用 F08；创建时不能跳过 F08 或 Host 确认。

信息不足、自然语言有歧义或多个候选都合理时，先向用户询问最少必要问题，不要替用户选择业务值。只读问题得到足够结果后立即停止并结束；不要因为页面存在上传或创建按钮就继续执行写入能力。

## 5. 输入与来源

九个 Tool 的外层能力输入包括：`scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`departmentCode`、`departmentOptionSetId`、`fileName`、`mediaType`、`contentBase64`、`request` 和 `validationCheckId`。无入参 Tool 使用严格空对象。下面进一步说明来源交接和完整 request 的嵌套字段。

```text
F01.options[].value
  → scenario
  → F04.options[].value = purchaseType
  → F04.optionSetId = purchaseTypeOptionSetId
  → F05.options[].value = departmentCode
  → F05.optionSetId = departmentOptionSetId
  → F06.requestId = policyRequestId
```

最终 request 必须同时保存业务选择和值的来源证明：

| request 路径 | 来源 |
| --- | --- |
| `scenario` | 用户给出的合法稳定代码或 F01 `options[].value` |
| `purchaseType` | 同一场景的 F04 `options[].value` |
| `departmentCode` | 同一场景/类型的 F05 `options[].value` |
| `selectionContext.purchaseTypeOptionSetId` | 产生当前 `purchaseType` 的同一次 F04 `optionSetId` |
| `selectionContext.departmentOptionSetId` | 产生当前 `departmentCode` 的同一次 F05 `optionSetId` |
| `selectionContext.policyRequestId` | 当前完整选择组合的 F06 `requestId` |

失效规则：

1. `scenario` 变化：清空旧 `purchaseType`、`departmentCode`、两个 optionSetId、政策字段和 policyRequestId。
2. `purchaseType` 变化：保留场景；清空旧部门、departmentOptionSetId、政策字段和 policyRequestId；使用当前 F04 来源重新调用 F05/F06。
3. `departmentCode` 变化：保留场景、类型和两个有效 optionSetId；清空旧政策字段和 policyRequestId，重新调用 F06。
4. F02/F03/F06 字段元数据刷新：重新检查现有草稿，不把旧元数据数组提交。
5. request 任一业务值、来源 ID 或附件 token 变化：旧 F08 checkId 和旧最终确认全部失效。

### 5.1 完整 request 构造

#### 5.1.1 顶层与来源字段

| 路径 | 类型/约束 | 值来源 |
| --- | --- | --- |
| `request.scenario` | enum | 用户或 F01 |
| `request.purchaseType` | enum | F04 当前选项 |
| `request.requestTitle` | string，4～120 字符 | 用户；必须与 base 同名字段相同 |
| `request.requesterName` | string，2～40 字符 | 用户 |
| `request.departmentCode` | `DPT-` + 3 位数字 | F05 当前选项 |
| `request.estimatedAmount` | number，>0 且 ≤100000000 | 用户；必须与 base 同名字段相同 |
| `request.selectionContext.purchaseTypeOptionSetId` | string | 当前 F04 |
| `request.selectionContext.departmentOptionSetId` | string | 当前 F05 |
| `request.selectionContext.policyRequestId` | string | 当前 F06 |

#### 5.1.2 `sections.baseApplication` 的 18 字段

F02 返回字段元数据；下表列的是要写入 request 的实际值。所有键都必须出现，附件可为空数组。

| 完整路径 | 类型/约束 | 值来源 |
| --- | --- | --- |
| `sections.baseApplication.suggestedSupplier` | string | 用户按 F02 提示填写/选择 |
| `sections.baseApplication.categoryPath` | string[2..5] | 用户从 F02 级联选项选择 |
| `sections.baseApplication.complianceRequirements` | string[1..20] | 用户从 F02 多选项选择 |
| `sections.baseApplication.priorityColor` | `#RRGGBB` | 用户或 F02 preset/default |
| `sections.baseApplication.neededDate` | `YYYY-MM-DD` | 用户或 F02 preset |
| `sections.baseApplication.requestTitle` | string | 用户；与顶层完全相同 |
| `sections.baseApplication.estimatedAmount` | number | 用户；与顶层完全相同 |
| `sections.baseApplication.stakeholderMentions` | string | 用户按 F02 提及规则填写 |
| `sections.baseApplication.procurementMode` | string option value | 用户从 F02 options 选择 |
| `sections.baseApplication.importanceRating` | number，0～5 | 用户按 F02 min/max/step 填写 |
| `sections.baseApplication.costCenter` | string option value | 用户从 F02 options 选择 |
| `sections.baseApplication.budgetRange` | `[number,number]`，前≤后 | 用户按 F02 slider 规则填写 |
| `sections.baseApplication.urgentDelivery` | boolean | 用户或 F02 default |
| `sections.baseApplication.deliveryTime` | `HH:mm` | 用户或 F02 preset |
| `sections.baseApplication.evaluationMembers` | string[1..20] | 用户从 F02 transfer options 选择 |
| `sections.baseApplication.ownerDepartment` | string option value | 用户从 F02 tree options 选择 |
| `sections.baseApplication.attachments` | upload token[]，最多3 | 每个 token 来自已确认 F07；无附件为 `[]` |
| `sections.baseApplication.justification` | string，1～1000 | 用户 |

#### 5.1.3 `sections.organizationProfile` 的 18 字段

F03 返回字段元数据；所有键都必须出现，资质附件可为空数组。

| 完整路径 | 类型/约束 | 值来源 |
| --- | --- | --- |
| `sections.organizationProfile.preferredPartner` | string | 用户按 F03 提示填写/选择 |
| `sections.organizationProfile.operatingRegion` | string[2..5] | 用户从 F03 级联选项选择 |
| `sections.organizationProfile.requiredCertifications` | string[1..20] | 用户从 F03 多选项选择 |
| `sections.organizationProfile.identityColor` | `#RRGGBB` | 用户或 F03 preset/default |
| `sections.organizationProfile.agreementExpiry` | `YYYY-MM-DD` | 用户或 F03 preset |
| `sections.organizationProfile.organizationReference` | string | 用户 |
| `sections.organizationProfile.annualCapacity` | number，0～100000000 | 用户 |
| `sections.organizationProfile.relationshipManagers` | string | 用户按 F03 提及规则填写 |
| `sections.organizationProfile.cooperationModel` | string option value | 用户从 F03 options 选择 |
| `sections.organizationProfile.minimumQualityRating` | number，0～5 | 用户按 F03 min/max/step 填写 |
| `sections.organizationProfile.primaryCategory` | string option value | 用户从 F03 options 选择 |
| `sections.organizationProfile.leadTimeWindow` | `[number,number]`，前≤后 | 用户按 F03 slider 规则填写 |
| `sections.organizationProfile.supportsRush` | boolean | 用户或 F03 default |
| `sections.organizationProfile.serviceStartTime` | `HH:mm` | 用户或 F03 preset |
| `sections.organizationProfile.servicePortfolio` | string[1..20] | 用户从 F03 transfer options 选择 |
| `sections.organizationProfile.responsibleUnit` | string option value | 用户从 F03 tree options 选择 |
| `sections.organizationProfile.qualificationFiles` | upload token[]，最多5 | 每个 token 来自已确认 F07；无附件为 `[]` |
| `sections.organizationProfile.organizationNotes` | string，1～1000 | 用户 |

#### 5.1.4 `sections.scenarioRequirements` 的 18 字段

F06 返回当前选择组合的字段元数据；选择变化后必须丢弃旧值并重新收集。所有键都必须出现，支持材料可为空数组。

| 完整路径 | 类型/约束 | 值来源 |
| --- | --- | --- |
| `sections.scenarioRequirements.policySupplier` | string | 用户按当前 F06 提示填写/选择 |
| `sections.scenarioRequirements.eligibleRegion` | string[2..5] | 用户从当前 F06 级联选项选择 |
| `sections.scenarioRequirements.mandatoryCredentials` | string[1..20] | 用户从当前 F06 多选项选择 |
| `sections.scenarioRequirements.riskColor` | `#RRGGBB` | 用户或当前 F06 preset/default |
| `sections.scenarioRequirements.policyEffectiveDate` | `YYYY-MM-DD` | 用户或当前 F06 preset |
| `sections.scenarioRequirements.policyReference` | string | 当前 F06 规则下由用户填写 |
| `sections.scenarioRequirements.spendLimit` | number，0～100000000 | 用户，遵守当前 F06 范围 |
| `sections.scenarioRequirements.approvalParticipants` | string | 用户按当前 F06 提及规则填写 |
| `sections.scenarioRequirements.sourcingRoute` | string option value | 用户从当前 F06 options 选择 |
| `sections.scenarioRequirements.riskToleranceRating` | number，0～5 | 用户按当前 F06 min/max/step 填写 |
| `sections.scenarioRequirements.policyCategory` | string option value | 用户从当前 F06 options 选择 |
| `sections.scenarioRequirements.permittedLeadTime` | `[number,number]`，前≤后 | 用户按当前 F06 slider 规则填写 |
| `sections.scenarioRequirements.expediteApproved` | boolean | 用户或当前 F06 default |
| `sections.scenarioRequirements.deliveryCutoff` | `HH:mm` | 用户或当前 F06 preset |
| `sections.scenarioRequirements.requiredServices` | string[1..20] | 用户从当前 F06 transfer options 选择 |
| `sections.scenarioRequirements.approverUnit` | string option value | 用户从当前 F06 tree options 选择 |
| `sections.scenarioRequirements.supportingDocuments` | upload token[]，最多5 | 每个 token 来自已确认 F07；无附件为 `[]` |
| `sections.scenarioRequirements.specialTerms` | string，1～1000 | 用户 |

#### 5.1.5 组装规则

1. 不把 F02 `fields`、F03 `profile` 或 F06 `policies` 数组放进 request。
2. 54 个 section 键都必须出现；非必传附件表现为空数组，不是省略字段。
3. 顶层 `requestTitle/estimatedAmount` 与 base 同名值严格一致。
4. 选项值用稳定 `value`，不要提交展示 `label`。
5. 三个来源 ID 原样保存，不从命名规律推算。
6. 构造完 request 后冻结或计算稳定摘要；F08 后不得原地修改。

## 6. 推荐组合配方

下列配方是经过验证的推荐组合，不是要求每个任务执行完整链。Agent 应根据用户已提供的信息省略不需要的发现步骤。

### 6.1 附件：单文件、多文件与 token 放置

F07 每次上传一份文件。Host 在每次传输前展示并确认：纯文件名、媒体类型、内容摘要、目标附件区。Tool 只接受 `fileName/mediaType/contentBase64`，不接受 `filePath`，也不允许用 `confirmed=true` 参数代替 Host 行为。

允许类型为 `text/plain`、`application/pdf`、`image/png`；解码后大小为 1～262144 字节。单次成功必须返回同名、同类型、同大小、`status=READY` 的合法 token。

多文件规则：

1. 为每个文件分别形成确认单元 `(fileName, mediaType, contentDigest, targetArray)`。
2. 每个确认单元最多调用 F07 一次；`maxAttempts=1` 是“每个已确认文件一次”，不是整份申请只能有一个附件。
3. 成功 token 只写入该次确认指定的数组：`attachments`、`qualificationFiles` 或 `supportingDocuments`。
4. 三个数组上限分别为 3、5、5；不要跨区复用 token，除非用户明确确认同一文件用于多个目标。
5. 任一上传超时、断连或响应丢失时，把该文件结果标为未知，不自动重试；人工核查或用户重新授权前，不把猜测 token 写入 request。

### 6.2 只校验流程

用户只想检查内容时：

1. 按第 6 节形成完整 request；无附件时三个附件数组仍存在且为 `[]`。
2. 调 F08 一次。业务拒绝、输入错误或缺少合法 checkId 时停止并说明需要修正的类别。
3. 成功时保留原 request 的稳定副本和 `checkId`，向用户说明“校验通过但尚未创建”。
4. 不调用 F09，不把 `valid=true`、`ACCEPTABLE` 或 checkId 说成创建成功。

F08 是只读、幂等校验。只有明确的瞬时网络问题才可由 Host 按运行时策略进行有界重试；非法输入、来源错配和业务拒绝不得原样自动重试。用户修改正文后是一次新的校验，不是对旧正文重试。

### 6.3 最终确认与创建

只有用户明确要求创建时执行：

1. 对准备创建的最终 request 调 F08。
2. 得到合法 `checkId` 后冻结该 request，计算稳定 `requestDigest`。
3. Host 展示：本地目标、申请标题/金额/申请人/部门等必要摘要、三个 section 完整状态、各区附件数量、将创建一条正式记录、F09 最多一次且不会自动重试。
4. 把用户本次确认绑定到 `requestDigest + checkId + target + sideEffectSummary`。旧确认、笼统确认或 Tool 参数中的布尔值都不算确认。
5. 只有本次确认成功，才把与 F08 canonical-equal 的同一 request 和同次 checkId 交给 F09。
6. F09 只调用一次。只有合法 201 回执才进入 `CREATED`。

如果确认后正文发生任何变化，返回 DRAFT，丢弃旧 checkId/确认，重新执行 F08 和确认。

## 7. 自由组合规则与停止条件

- 只读 Tool 可以按需自由选择和组合；不必每次运行全部能力或完整调用链。
- 已有合法稳定值和同源来源 ID 时无需重复发现；缺少来源证明时只补最小上游 Tool。
- 用户请求有歧义、信息不足或出现多个候选时，先澄清，不替用户作业务选择。
- 只问字段、选项或政策时，在回答问题后停止并结束任务，不进入 F07/F08/F09。
- 只校验时在 F08 成功或失败后停止；没有明确创建目标不得调用 F09。
- 上传和创建不属于自由试探能力：必须进入各自确认子图，任何未知结果都立即停止并人工核查。
- Skill 是推荐组合知识，不垄断 Tool 使用方式；但任何自由组合都不能绕过输入契约、来源同源、Host 确认和不重试规则。

## 8. 输出组织

| Tool | 成功输出 | Agent 如何使用 |
| --- | --- | --- |
| F01 | `options` | 选择 `value`，不要把 label 当代码 |
| F02 | `fields` | 用于解释/收集 base 实际值 |
| F03 | `requestId`、`view`、`profile` | 用 profile 收集组织档案值；上下文 requestId 不进入 selectionContext |
| F04 | `requestId`、`optionSetId`、`scenario`、`options` | 类型 value 和 optionSetId 交给 F05/F06/request |
| F05 | `requestId`、`optionSetId`、`scenario`、`purchaseType`、`options` | 部门 value 和 optionSetId 交给 F06/request |
| F06 | `requestId`、`view`、`scenario`、`purchaseType`、`policies` | requestId 进入 policyRequestId；policies 收集第三组值 |
| F07 | `token`、`fileName`、`mediaType`、`size`、`status` | READY token 进入确认指定的一个附件数组 |
| F08 | `valid`、`result`、`checkId` | 说明仅校验；创建时把 checkId 与原 request 交给 F09 |
| F09 | `receiptId`、`status`、`createdAt` | 合法 201 才向用户报告创建成功 |

按用户问题只输出必要结果，不输出私有 evidenceRef、内部基准路径、整份无关元数据、base64 内容或用户没有要求查看的完整正文。

## 9. 失败分类与恢复

| 类别 | 典型情况 | Agent 行为 | 自动重试 |
| --- | --- | --- | --- |
| 输入错误 | 缺字段、未知字段、类型/格式/范围不合法 | 回到草稿，按字段定义修正 | 否 |
| 来源错配/过期 | optionSetId、policyRequestId 与当前选择不同源 | 刷新产生该 ID 的最小只读 Tool；清空所有下游失效状态 | 否 |
| 上传拒绝 | 文件名、类型、base64、大小不合法 | 向用户报告约束类别；不读取路径、不篡改文件 | 否 |
| 上传未知 | F07 超时、断连、响应丢失 | 标记该文件结果未知，保留确认摘要供人工核查 | 否 |
| 业务校验拒绝 | F08 非 ACCEPTABLE 或无 checkId | 不调用 F09；修正正文后重新校验 | 否 |
| 校验瞬时故障 | F08 网络瞬时错误 | 由 Host 按有界只读策略决定；正文变化时作为新校验 | 仅有界 |
| 创建冲突 | F09 返回 409 | 不再调用；人工核查是否已有记录 | 否 |
| 创建明确失败 | 在确定没有创建副作用的前置校验错误 | 返回草稿或重新校验；仍不得隐式重试 F09 | 否 |
| 创建未知 | F09 超时、断连、5xx 后响应状态不可信或响应丢失 | 记录匿名操作时间、目标、requestDigest、checkId；报告“副作用未知”，人工核查前禁止再次创建 | 否 |
| 回执非法 | 非 201、缺 receiptId、status 非 CREATED、createdAt 非法 | 不宣称成功；按未知结果保守处理 | 否 |

参数或 `inputSchema` 错误、来源 token/ID 错配、HTTP 失败、网络超时/断连、响应/出参结构非法、空结果或 404 不存在必须分类处理。只对明确只读且瞬时的故障采用有界策略；所有写入相关失败和未知结果都禁止自动重试。

## 10. 完整调用示例

以下示例使用合成值。示例中的“保存”表示 Agent 在会话状态中保存，不表示写入页面或目标服务。每个示例都明确用户目标、调用步骤、停止条件和回答/输出。

### 示例 1：只查询场景，最小调用后停止

用户：“这个页面支持哪些采购场景？”

用户目标是只发现场景；调用 `list_procurement_scenarios`：

```json
{"name":"list_procurement_scenarios","arguments":{}}
```

停止条件：得到非空 options。Agent 回答 `options` 的中文 label 和稳定 value，不调用 F02～F09。

### 示例 2：从已知场景查询部门和专项政策

用户已明确 `scenario=routine`，但没有类型、部门和来源 ID：

用户目标是得到当前政策字段；调用步骤依次使用 `list_procurement_purchase_types`、`list_procurement_departments`、`get_form_procurement_policy_fields`：

```json
{"name":"list_procurement_purchase_types","arguments":{"scenario":"routine"}}
```

选择 `purchaseType=goods` 并保存 F04 `optionSetId=ptset_routine_202607`：

```json
{"name":"list_procurement_departments","arguments":{"scenario":"routine","purchaseType":"goods","purchaseTypeOptionSetId":"ptset_routine_202607"}}
```

选择 `departmentCode=DPT-101` 并保存 F05 `optionSetId=deptset_routine_goods_202607`：

```json
{"name":"get_form_procurement_policy_fields","arguments":{"scenario":"routine","purchaseType":"goods","purchaseTypeOptionSetId":"ptset_routine_202607","departmentCode":"DPT-101","departmentOptionSetId":"deptset_routine_goods_202607"}}
```

停止条件：F06 返回当前组合的 policies 和 requestId。Agent 回答政策字段说明，并保存 F06 `requestId` 供后续 request 使用；用户没有要求校验或创建，因此结束。

### 示例 3：两份文件分别确认并上传到不同附件区

Host 先分别确认 `(requirements.txt, text/plain, digest-A, baseApplication.attachments)` 和 `(certificate.pdf, application/pdf, digest-B, organizationProfile.qualificationFiles)`。

用户目标是上传两份已确认文件；每个调用步骤使用一次 `upload_procurement_attachment`：

```json
{"name":"upload_procurement_attachment","arguments":{"fileName":"requirements.txt","mediaType":"text/plain","contentBase64":"aGVsbG8="}}
```

成功后把返回 token 只放入 `sections.baseApplication.attachments`。再对第二个确认单元调用：

```json
{"name":"upload_procurement_attachment","arguments":{"fileName":"certificate.pdf","mediaType":"application/pdf","contentBase64":"JVBERg=="}}
```

停止条件：两个文件分别得到 READY token，或任一结果未知。成功时把第二个 token 只放入 `sections.organizationProfile.qualificationFiles`，回答已就绪的附件数量；两个调用各一次，未知时结束且不自动重试。

### 示例 4：完整 request 只校验，不创建

用户目标是只检查内容。Agent 按第 5 节组装三组各 18 字段、三个来源 ID 和顶层字段；完整可调用 request 见 `MCP.zh-CN.md` 第 5.4 节。调用步骤只使用 `validate_procurement_request`：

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
          "suggestedSupplier": "华辰精密制造", "categoryPath": ["material", "machining"],
          "complianceRequirements": ["quality"], "priorityColor": "#1677ff", "neededDate": "2026-07-31",
          "requestTitle": "第三季度生产线备件采购", "estimatedAmount": 500000,
          "stakeholderMentions": "@采购运营组", "procurementMode": "inquiry", "importanceRating": 4,
          "costCenter": "CC-110", "budgetRange": [20, 80], "urgentDelivery": false, "deliveryTime": "10:00",
          "evaluationMembers": ["buyer-lead"], "ownerDepartment": "DPT-101", "attachments": [],
          "justification": "生产线设备维护所需备件，按既定准入和验收流程采购。"
        },
        "organizationProfile": {
          "preferredPartner": "profile-recommended-a", "operatingRegion": ["east", "shanghai"],
          "requiredCertifications": ["quality"], "identityColor": "#1677ff", "agreementExpiry": "2026-04-01",
          "organizationReference": "ORG-2026-001", "annualCapacity": 5000000,
          "relationshipManagers": "@procurement-manager", "cooperationModel": "direct", "minimumQualityRating": 4,
          "primaryCategory": "production-material", "leadTimeWindow": [7, 30], "supportsRush": false,
          "serviceStartTime": "09:30", "servicePortfolio": ["installation"], "responsibleUnit": "east-operations",
          "qualificationFiles": [], "organizationNotes": "组织合作档案已核对，交付边界和准入资料完整。"
        },
        "scenarioRequirements": {
          "policySupplier": "policy-recommended-a", "eligibleRegion": ["east", "shanghai"],
          "mandatoryCredentials": ["quality"], "riskColor": "#2f855a", "policyEffectiveDate": "2026-04-01",
          "policyReference": "POL-ROUTINE-GOODS", "spendLimit": 1000000,
          "approvalParticipants": "@procurement-manager", "sourcingRoute": "direct", "riskToleranceRating": 4,
          "policyCategory": "production-material", "permittedLeadTime": [3, 15], "expediteApproved": true,
          "deliveryCutoff": "14:30", "requiredServices": ["installation"], "approverUnit": "east-operations",
          "supportingDocuments": [], "specialTerms": "按常规货物采购政策完成询比价、到货验收与质量归档。"
        }
      }
    }
  }
}
```

停止条件：F08 返回成功或明确失败。成功后 Agent 回答“校验通过、尚未创建”和 checkId 的用途；不调用 F09，任务结束。

### 示例 5：校验、最终确认并单次创建

用户目标是正式创建。Agent 使用与示例 4 完全相同的 request 调 `validate_procurement_request`，保存原对象和 checkId；Host 展示目标、摘要、附件数量、副作用和不重试规则，把确认绑定到该 request digest 与 checkId，随后单次调用 `create_procurement_request`。

确认后，F09 的 `arguments.request` 必须是保存的同一完整对象，不能重建为“看起来相同”的裁剪对象。以下伪代码中的 `finalRequest` 就是示例 4 展开的完整 JSON；它不是路径、字符串或摘要：

```javascript
const finalRequest = deepFreeze(/* 示例 4 中完整的 request JSON 对象 */);
const validation = await tools.call("validate_procurement_request", {
  request: finalRequest,
});
await host.confirm({
  requestDigest: stableDigest(finalRequest),
  validationCheckId: validation.data.checkId,
  target: "本地采购申请服务",
  sideEffect: "创建一条正式采购申请；最多调用一次；结果未知时禁止重试",
});
const created = await tools.call("create_procurement_request", {
  request: finalRequest,
  validationCheckId: validation.data.checkId,
});
```

可直接发送、完整展开且没有占位字符串的 F08/F09 `tools/call.params` 见 `MCP.zh-CN.md` 第 13、14 节。停止条件是 F09 首次得到合法回执或任何失败/未知结果。Agent 只调用 F09 一次；合法 201 后回答 receiptId、CREATED 和 createdAt。

### 示例 6：创建结果未知

用户目标原本是创建，调用 `create_procurement_request` 已发送，但连接在读取响应前断开。停止条件立即满足：结果未知。Agent 不再次调用 F09，不把它说成“创建失败”或“创建成功”；保存匿名操作时间、目标类别、requestDigest 和 checkId，回答“创建副作用未知，需要人工核查”。即使用户立即说“再试一次”，也结束自动流程并等待人工核查结果。

## 11. 安全、隐私和 dry-run

- Agent 可以自由组合只读 Tool，不必运行完整链。
- MCP `dry-run` 只验证输入与执行计划，不访问目标接口，不替代真实校验或 Host 确认。
- F07 不接收路径；base64 内容不得回显到最终答复。
- 上传和创建分别需要动作时确认；旧确认不能复用。
- F09 非幂等、最多一次、不自动重试；未知副作用结果优先人工核查。
- 不猜测 optionSetId、policyRequestId、attachment token 或 validation checkId。
- 不把字段元数据当业务值，不把 F08 校验回执当创建回执。
- 不输出私有基准、证据引用、内部路径或与用户目标无关的完整正文。

## 12. Agent 自检清单

- [ ] 我是否选择了完成目标所需的最小 Tool 集？
- [ ] 已知值是否让我可以跳过某些发现 Tool？
- [ ] 当前 `scenario/purchaseType/departmentCode` 与三个来源 ID 是否同源且未失效？
- [ ] 三个 section 是否各有 18 个实际业务值，而不是元数据？
- [ ] 54 个 section 键是否齐全，三个附件键是否至少为空数组？
- [ ] 顶层标题/金额是否与 base 同名字段完全相同？
- [ ] 每个附件是否分别确认、只上传一次并放入正确数组？
- [ ] 只校验时是否在 F08 后停止？
- [ ] 创建前是否用最终正文重新校验并取得合法 checkId？
- [ ] Host 确认是否绑定 requestDigest、checkId、目标和副作用？
- [ ] F09 是否使用完全相同的 request 且只调用一次？
- [ ] 我是否只以合法 201 创建回执判断成功？
- [ ] 超时、断连或响应丢失时是否报告副作用未知并禁止自动重试？
