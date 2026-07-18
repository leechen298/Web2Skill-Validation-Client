---
name: "supplier-catalog"
description: "当用户需要发现企业采购目录支持的场景或区域、解释高级筛选、按采购与服务条件搜索供应商、翻页排序或读取已选供应商详情时，按目标自由组合八项只读 MCP 能力；不用于创建采购申请、修改供应商或自动选择搜索结果。"
---

# 供应商目录发现、检索与详情查询

## 定位与适用范围

本 Skill 是面向供应商目录只读任务的中文指导知识，不是强制 Workflow，也不是把页面全部动作封装成一个大 Tool。Agent 应先判断用户目标，再选择能完成目标的最小 Tool 集；用户已经提供合法且仍有效的输入时，可以跳过重复发现步骤。

本文件负责说明意图识别、参数收集、Tool 选择、跨 Tool handoff、条件分支、停止条件、失败恢复和面向用户的结果组织。页面用途与边界以 `PAGE.md` 为准；单个 Tool 的精确 `title/description/inputSchema/outputSchema/annotations`、HTTP 和 MCP 错误语义以实际 `tools/list`、`tools/call` 与 `MCP.zh-CN.md` 为准。三者不一致时不得自行猜测，应把不一致视为契约错误。

## 适用场景

- 用户询问目录支持哪些采购场景、服务省份或城市；
- 用户给出中文场景、采购类型、省份或城市，需要发现对应合法 value；
- 用户需要理解高级筛选区的字段、控件、选项或约束；
- 用户只查询指定采购场景和类型对应的政策筛选字段；
- 用户按关键词、采购条件、服务区域或高级条件搜索供应商；
- 用户需要复用同一查询条件翻页或改变排序；
- 用户已经明确供应商 ID，或者从搜索结果中明确选中一条记录，需要读取完整详情。

## 不适用场景

- 创建、编辑、审批、停用或删除供应商；
- 创建采购申请、上传采购申请附件或提交审批；
- 用户只想解释页面整体用途而不要求执行查询，此时优先依据 `PAGE.md` 回答；
- 从本机路径读取文件、访问未声明外部系统或执行任意网络请求；
- 在搜索返回多条结果时替用户默认选择第一条；
- 把字段元数据、来源 ID 或 dry-run 回执当成真实业务查询结果。

## 工具目录

每个 Tool 都有独立使用价值。以下说明必须与实际 MCP 元数据一致；输出交接只描述编排需要的关键字段，完整 Schema 仍以 `MCP.zh-CN.md` 和 `tools/list` 为准。

### T01 `list_procurement_scenarios`

适用时机：用户询问合法采购场景，或只给出中文场景名称而没有稳定 value。输入为无入参的空对象 `arguments={}`。这是本地只读能力，输出 `options` 中的 label/value；由用户或上下文选中的 value 可交接为下游 `scenario`。用户只做关键词、区域或已知 ID 查询，或者已经有仍有效的合法 `scenario` 时应跳过；返回选项并回答当前问题后可以独立结束任务。

### T02 `list_service_provinces`

适用时机：用户询问服务覆盖省份，或只有中文省份名称而没有稳定 value。输入为无入参的空对象 `arguments={}`。这是本地只读能力，输出 `options` 中的 label/value；选中的 value 可交接为 T06 `province` 或 T07 `serviceProvince`。用户不使用区域条件，或者已经有仍有效的合法省份 value 时无需调用；只问省份时返回结果并直接回答后停止。

### T03 `get_supplier_table_context`

适用时机：用户需要解释、收集或构造高级筛选条件。输入为无入参的空对象 `arguments={}`。这是单次 GET 的只读能力，输出 `requestId`、`view` 和 `profile`；其中 `profile` 是字段元数据，必须先解释并收集用户实际值，再交接为 T07 `filters`，不能直接复制元数据数组。用户只用关键词、采购条件、区域条件或已知 ID 且不需要高级字段时应跳过；只解释筛选字段时回答后独立结束。

### T04 `list_procurement_purchase_types`

适用时机：已知采购场景，需要发现该场景允许的采购类型和来源证明。唯一必填输入 `scenario` 来自用户合法 value，或 T01 中经用户/上下文选中的选项。该 Tool 是单次 GET 的只读能力，输出 `options`、`requestId` 与 `optionSetId`；选中的类型 value 交接为 `purchaseType`，`optionSetId` 原样传给 T05/T07。用户不使用采购条件，或已经持有同一场景下仍有效的类型与来源 ID 时应跳过，不得跨场景复用旧输出。

### T05 `get_table_procurement_policy_fields`

适用时机：用户只查政策字段，或采购维度搜索需要政策来源证明。三个必填输入是 `scenario`、选中的 `purchaseType`、以及同一次 T04 返回的 `purchaseTypeOptionSetId`。这是单次 GET 的只读能力，输出 `requestId` 和 `policies`；字段元数据用于收集筛选值，`requestId` 交接为 T07 `policyRequestId`。不使用采购维度，或已有同一场景/类型组合的有效来源时应跳过；来源不同源时必须停止，不能猜测替代 ID。

### T06 `list_service_cities`

适用时机：已知服务省份，需要发现该省份允许的城市和来源证明。唯一必填输入 `province` 来自用户合法 value，或 T02 中经用户/上下文选中的选项。该 Tool 是单次 GET 的只读能力，输出 `cities`、`requestId` 和 `optionSetId`；选中的城市 value 交接为 T07 `serviceCity`，来源 ID 交接为 `serviceCityOptionSetId`。用户不使用城市条件，或已有同一省份下仍有效的城市与来源 ID 时应跳过，不得跨省复用。

### T07 `search_suppliers`

适用时机：读取初始列表、关键词检索、组合筛选、翻页或排序。全部顶层输入在 Schema 上可选，包括 `keyword`、`scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`policyRequestId`、`serviceProvince`、`serviceCity`、`serviceCityOptionSetId`、`filters`、`page`、`pageSize`、`sortBy`、`sortOrder`；但采购组或区域组一旦出现就条件必填整组。该 Tool 是单次 GET 的只读能力，输出 `items`、`total`、`page`、`pageSize` 和 `sort`；用户或上下文明确选中的 `items[].id` 才能交接为 T08 `supplierId`。用户只查选项、元数据、政策字段或已有明确 ID 时跳过；空列表时报告零结果并停止。

### T08 `get_supplier_detail`

适用时机：用户已有格式合法的供应商 ID，或已明确选中搜索结果中的某条记录。唯一必填输入 `supplierId` 必须来自用户明确提供，或 T07 中经用户/上下文选中的 `items[].id`。这是单次 GET 的只读能力，输出 `supplier`，其中至少以 `id`、`code`、`name`、`status` 核对目标并回答详情。用户只要列表、结果为空、多条候选尚未确定或 ID 来源不明时不得调用；禁止默认选择第一条，详情返回后结束任务。

## 输入收集与校验

### 基础输入

| 输入 | 类型与约束 | 是否必需 | 获取和使用规则 |
| --- | --- | --- | --- |
| `keyword` | string，1..120 字符 | 可选 | 用户提供的名称或编码关键词；只按关键词查找时可直接调用 T07 |
| `scenario` | enum：`routine/urgent/innovation` | 采购条件组内必需 | 来自用户合法 value 或 T01 的选中项；不能只凭中文 label 猜 value |
| `purchaseType` | enum：`goods/services/framework` | 采购条件组内必需 | 必须属于 T04 为当前 `scenario` 返回的选项 |
| `purchaseTypeOptionSetId` | string | 采购条件组内必需 | 必须原样来自当前场景的 T04 `optionSetId` |
| `policyRequestId` | string | 采购条件组内必需 | 必须原样来自当前场景和类型组合的 T05 `requestId` |
| `serviceProvince` | enum：`shanghai/jiangsu/guangdong/zhejiang` | 区域条件组内必需 | 搜索使用的服务省份；T06 的输入字段名是 `province`，传给 T07 时改用 `serviceProvince` |
| `serviceCity` | enum | 区域条件组内必需 | 必须属于 T06 为当前省份返回的 `cities[].value` |
| `serviceCityOptionSetId` | string | 区域条件组内必需 | 必须原样来自当前省份的 T06 `optionSetId` |
| `filters` | object，闭集 | 可选 | 根据 T03 `profile` 和 T05 `policies` 向用户收集实际值；禁止把元数据数组直接填入 |
| `page` | integer，1..1000，默认 1 | 可选 | 翻页时保留原查询条件，只改变页码 |
| `pageSize` | integer，1..50，默认 10 | 可选 | 不应超过 Tool schema 上限 |
| `sortBy` | enum：`registeredAt/qualityScore/annualCapacity/leadTimeDays`，默认 `registeredAt` | 可选 | 改排序时保留原查询条件 |
| `sortOrder` | enum：`ascend/descend`，默认 `descend` | 可选 | 必须和 `sortBy` 一起解释给用户 |
| `supplierId` | string，格式 `SUP-` 加三位数字 | T08 必需 | 来自用户明确提供，或从 T07 结果中明确选中的记录；禁止默认取第一条 |

### `filters` 闭集

允许键为 `recommendation`、`minCapacity`、`spendLimit`、`category`、`regionPath`、`certifications`、`cooperationMode`、`registeredFrom`、`registeredTo`、`deliveryTime`、`ownerUnit`、`serviceTags`、`stakeholderMention`、`qualityRating`、`leadTimeRange`、`urgent`、`brandColor`、`attachmentToken`。值的精确类型、范围、日期/时间格式和枚举以 T07 `inputSchema` 为准；未声明键不得透传。

### 条件组

1. 采购条件组是 `scenario + purchaseType + purchaseTypeOptionSetId + policyRequestId`。出现任一项时四项必须同时出现且同源。
2. 区域条件组是 `serviceProvince + serviceCity + serviceCityOptionSetId`。出现任一项时三项必须同时出现且同源。
3. 两个条件组彼此独立，可以只使用其中一组，也可以合并后只调用一次 T07。
4. T07 允许 `{}`，表示按默认分页和排序读取初始列表；这不要求先运行八个 Tool。
5. `filters` 独立于上述两组，但字段语义不明确时应先读取 T03/T05 元数据并向用户确认值。

## 能力路由

路由所需输入完整集合为 `keyword`、`scenario`、`purchaseType`、`purchaseTypeOptionSetId`、`policyRequestId`、`serviceProvince`、`serviceCity`、`serviceCityOptionSetId`、`filters`、`page`、`pageSize`、`sortBy`、`sortOrder` 和 `supplierId`；T06 单独使用 `province`。采购四字段与区域三字段分别按条件组同时提供，详情只接受明确目标。输入类型、来源、默认值、格式和失效规则见上一节；不能为了满足字段列表而编造值。

## Handoff 与来源有效期

| 上游选择或输出 | 下游输入 | 交接方式 | 失效条件 |
| --- | --- | --- | --- |
| T01 中选中的 `options[].value` | T04/T05/T07 `scenario` | 用户或上下文选择，不是默认第一项 | 用户改变采购场景 |
| T04 中选中的 `options[].value` | T05/T07 `purchaseType` | 用户或上下文选择 | 场景改变，或用户改选采购类型 |
| T04 `optionSetId` | T05/T07 `purchaseTypeOptionSetId` | 原样复制 | 场景改变或重新获取采购类型 |
| T05 `requestId` | T07 `policyRequestId` | 原样复制 | 场景、类型或采购类型来源 ID 任一改变 |
| T02 中选中的 `options[].value` | T06 `province`、T07 `serviceProvince` | 用户或上下文选择；进入 T07 时字段名变化 | 用户改变省份 |
| T06 中选中的 `cities[].value` | T07 `serviceCity` | 用户或上下文选择 | 省份改变或用户改选城市 |
| T06 `optionSetId` | T07 `serviceCityOptionSetId` | 原样复制 | 省份改变或重新获取城市 |
| T03 `profile` / T05 `policies` | T07 `filters` | 先解释元数据、收集用户值，再按字段键构造；不是直接复制数组 | 字段定义刷新，或用户改变筛选意图 |
| T07 中明确选中的 `items[].id` | T08 `supplierId` | 必须由用户或已有对话上下文确定目标；`*` 表示集合中被选中的元素 | 查询结果改变、用户改选或无法唯一确定目标 |

来源 ID 只能复用在产生它的同一上游选择组合中。翻页、改变 `pageSize` 或改变排序不使采购/区域来源 ID 失效；改变场景、类型、省份或城市会使对应下游选择和来源 ID 失效。失效后先重新调用产生该值的上游 Tool，再执行尚未完成的下游只读调用；不得用相同失效参数原样自动重试。

## 意图路由

| 用户目标 | 最小调用集合 | 需要补充或选择的内容 | 停止条件 |
| --- | --- | --- | --- |
| 查看采购场景 | T01 | 无 | 展示选项后停止 |
| 查看服务省份 | T02 | 无 | 展示选项后停止 |
| 查看某省城市 | T06；省份 value 未知时 T02 → T06 | 省份 | 展示城市后停止 |
| 解释高级筛选 | T03 | 需要解释的字段或目标 | 给出字段、选项和约束后停止 |
| 查看采购政策字段 | T04 → T05；场景未知时先 T01 | 场景、采购类型 | 展示政策字段后停止，不搜索供应商 |
| 关键词或初始列表 | T07 | 可选关键词 | 返回列表或空结果后停止 |
| 按采购条件搜索 | T04 → T05 → T07；合法来源已具备时可直接 T07 | 场景、类型及同源来源 ID | 返回列表或空结果后停止 |
| 按区域搜索 | T06 → T07；合法来源已具备时可直接 T07 | 省份、城市及同源来源 ID | 返回列表或空结果后停止 |
| 组合采购、区域和高级筛选 | 必要发现 Tool → 一次 T07 | 两个完整条件组及实际 filter 值 | 返回列表或空结果后停止 |
| 翻页或改排序 | 再次 T07 | 保留查询条件，改变分页/排序 | 返回目标页后停止 |
| 已知 ID 查看详情 | T08 | 合法 `supplierId` | 返回详情或明确不存在后停止 |
| 从列表查看详情 | T07 → 用户/上下文选择 → T08 | 必须确定具体记录 | 返回选中记录详情后停止 |

## 推荐组合配方

本 Case 没有强制 `workflow.json`。以下是推荐配方而非固定流程；Agent 可以按需自由选择、增补、跳过或重排只读 Tool，不必每次调用完整链。

1. 采购条件配方：必要时 T01 发现 `scenario`；T04 获取类型和 `optionSetId`；用户选类型后调用 T05；将四项采购条件交给 T07。
2. 区域条件配方：必要时 T02 发现省份；T06 获取城市和 `optionSetId`；用户选城市后将三项区域条件交给 T07。
3. 组合配方：采购链和区域链互相独立，可在没有数据依赖时分别完成；得到两组完整条件后合并到一次 T07，不能各搜索一次再由 Agent 私自合并结果。
4. 高级筛选配方：先用 T03/T05 理解字段，再向用户收集实际值，将值写入 T07 `filters`；元数据本身不等于用户输入。
5. 列表详情配方：T07 返回一页摘要；若结果唯一且用户目标明确指向该记录，可以确认后使用其 ID；若有多条候选，先展示足够摘要让用户选择，再调用 T08。
6. 翻页排序配方：保留原查询条件和仍有效的来源 ID，只修改 `page/pageSize/sortBy/sortOrder` 后再次调用 T07。

## 工作流

本 Case 不存在强制 Workflow。Agent 可以按需自由选择和组合只读能力，并根据用户已知信息跳过、增补或重排步骤；不必每次运行完整调用链。上节配方只提供已验证的推荐顺序，不把八个 Tool 固定串成一个页面级操作。

来源 ID 的同源约束由 Function 和 API 最终强制执行，但 Agent 仍应在调用前遵守 handoff 规则。任何推荐组合都必须在当前目标满足、出现空结果、发生不可恢复失败或需要用户选择时停止。

## 自由组合规则与停止条件

- Agent 可以按需自由选择和组合这些只读能力，不必每次运行完整调用链；推荐配方不限制新的合法只读组合。
- 每个 Tool 都有独立业务价值；Skill 提供经过验证的组合知识，但不限制 Agent 为新的只读目标自由组合。
- 用户已经给出合法且可信的值时跳过发现 Tool；来源 ID 缺失、来源不明或上游选择改变时必须刷新对应能力。
- T01/T02/T03 之间没有数据依赖，可以在确有多个独立目标时并行；不能为了“可能有用”而预取全部能力。
- 用户只问选项、字段或政策时，在返回该信息后停止，不继续搜索供应商。
- T07 返回 `items=[]` 是合法成功：报告零条结果并停止，不调用 T08。
- T07 返回多条结果且用户未指定目标时，展示可区分摘要并等待选择，不默认 `items[0]`。
- 用户信息不足、存在多个候选或目标有歧义时，先补充信息或请求选择；无法消除歧义就停止，不能替用户猜测。
- 当前用户目标一旦满足就停止；后续翻页、排序或详情由用户追问或明确上下文触发。

## 输出

- T01/T02 的 `options` 和 T04 的 `options`、T06 的 `cities`：保留 label/value 对应关系；面向用户优先展示 label，内部调用使用 value。
- T03 的 `requestId`、`view`、`profile` 与 T05 的 `requestId`、`view`、`policies`：说明这是字段元数据或来源证明，不把它们说成供应商数据。
- T04/T06 的 `optionSetId`、T05 的 `requestId`：只作为 handoff 使用，除非用户明确调试协议，否则不必展示其具体值。
- T07 的 `items`、`total`、`page`、`pageSize`、`sort`：报告总数、当前页、每页数量、实际排序和与问题相关的摘要；`items=[]` 明确表述为“查询成功但没有匹配记录”。
- T08 的 `supplier`：明确详情对应的 `id`、`code`、`name`、`status`，只展示当前问题需要的字段，不把列表摘要误报为完整详情。
- 不输出私有 `evidenceRef`、基准路径、实现代码或无关整份元数据；不要把 `status=200` 或 dry-run 回执单独解释为业务查询已经成功。

## 失败处理

| 失败类别 | 识别方式 | Agent 动作 | 是否重试 |
| --- | --- | --- | --- |
| 参数缺失、额外字段、类型/枚举/格式错误 | Tool Execution Error，且尚未产生 HTTP | 指出需要纠正的输入；合法值未知时调用发现 Tool 或询问用户 | 不原样重试 |
| 用户值不在上游选项中 | T01/T02/T04/T06 结果不包含该值 | 展示合法选项并请用户改选，不猜测近似值 | 用户改选后可继续 |
| 来源 ID 过期或不同源 | T05/T07 拒绝 `optionSetId/requestId` | 重新调用产生该来源的上游 Tool；清除所有受影响下游状态 | 只重试尚未执行的下游步骤，不重放旧参数 |
| HTTP、网络或非 200 失败 | Tool Execution Error | 报告对应能力暂时失败并停止依赖链 | 不自动重试；用户要求后才重新执行 |
| 业务错误对象或响应结构不完整 | `isError=true`，缺少必需字段或响应与输入不一致 | 视为失败，不能用空对象或部分字段继续 handoff | 不自动重试 |
| 搜索无匹配 | T07 成功且 `items=[]/total=0` | 明确报告零结果并停止；可建议用户放宽条件 | 不是错误，不自动查详情 |
| 搜索结果有歧义 | 多条候选且用户未指定 | 展示摘要并请求选择 | 选择前不调用 T08 |
| 详情不存在或 ID 不一致 | T08 404 或响应 ID 与输入不同 | 报告该目标无法读取，不改查其他 ID | 不自动重试 |

任何失败都不能被包装成 `isError=false` 的空成功。刷新来源后继续属于“重新建立有效输入”，不等于对相同失败请求进行自动重试。

## 安全

- 八个 Tool 全部只读、幂等、非破坏、闭域；本 Skill 不创建、修改、审批或删除数据，不需要强制 Workflow 或副作用确认。
- MCP dry-run 只校验参数、目标和只读策略，必须在联网前短路；dry-run 不返回真实业务结果，也不能替代实际调用。
- 不自动重试失败请求，不进行无上限调用，不调用未声明 Tool，不访问任意 origin。
- 不猜测或编造 `optionSetId`、`requestId`、`supplierId`、枚举 value；来源证明必须来自当前有效上游结果。
- 表格高级筛选中的 Upload 仅由 UI_MATRIX 录制覆盖，不属于本 8 Tool 包；不得把本机路径或文件内容传给这些 Tool。
- 只向用户返回完成当前问题所需的信息，不泄露私有验证基准、evidenceRef、文件路径或实现细节。

## 完整调用示例

### 示例 1：只发现采购场景

用户目标：“这个目录支持哪些采购场景？”

调用 `list_procurement_scenarios`：

```json
{"name":"list_procurement_scenarios","arguments":{}}
```

输出与回答：读取 `data.options`，向用户展示 label，并在内部保留 value 供后续选择。停止条件：用户没有继续提出类型、政策或供应商查询时立即结束，不调用其余七个 Tool。

### 示例 2：查看指定省份的服务城市

用户目标：“上海有哪些可选服务城市？”用户只有中文省份名，没有稳定 value。

第一步调用 `list_service_provinces`：

```json
{"name":"list_service_provinces","arguments":{}}
```

从 `data.options` 中确认“上海”对应 `shanghai` 后调用 `list_service_cities`：

```json
{"name":"list_service_cities","arguments":{"province":"shanghai"}}
```

输出与回答：展示 `data.cities` 的 label；保留 value 和 `optionSetId` 仅供用户后续区域搜索。停止条件：当前目标只问城市，回答后结束，不调用 `search_suppliers`。

### 示例 3：直接关键词搜索并处理空结果

用户目标：“按名称查找某办公设备伙伴。”用户不要求采购或区域筛选。

调用 `search_suppliers`：

```json
{"name":"search_suppliers","arguments":{"keyword":"办公设备","page":1,"pageSize":10}}
```

输出与回答：若 `items` 非空，报告 `total/page/pageSize/sort` 和必要摘要；若 `items=[]`，明确查询成功但无匹配。停止条件：列表或零结果已经回答用户问题，两种情况都不自动调用 `get_supplier_detail`。

### 示例 4：组合采购条件与区域条件搜索

用户目标：“查询上海浦东可服务常规货物采购的供应商。”假设用户尚无来源 ID。

先调用 `list_procurement_purchase_types`（场景 value 已明确）：

```json
{"name":"list_procurement_purchase_types","arguments":{"scenario":"routine"}}
```

确认用户选择 `goods`，把同一次结果的 `optionSetId` 交给 `get_table_procurement_policy_fields`：

```json
{"name":"get_table_procurement_policy_fields","arguments":{"scenario":"routine","purchaseType":"goods","purchaseTypeOptionSetId":"ptset_routine_202607"}}
```

并独立调用 `list_service_cities` 获取上海城市来源：

```json
{"name":"list_service_cities","arguments":{"province":"shanghai"}}
```

确认用户选择 `shanghai-pudong` 后，把两个完整条件组合并到一次 `search_suppliers`：

```json
{"name":"search_suppliers","arguments":{"scenario":"routine","purchaseType":"goods","purchaseTypeOptionSetId":"ptset_routine_202607","policyRequestId":"pol_table_routine_goods_catalog_202607","serviceProvince":"shanghai","serviceCity":"shanghai-pudong","serviceCityOptionSetId":"cityset_shanghai_202607","page":1,"pageSize":10}}
```

输出与回答：只以 `search_suppliers` 返回的 `items/total/page/pageSize/sort` 组织列表回答；不要分别搜索采购条件和区域条件后私自求交集。停止条件：返回组合条件下的列表或零结果后结束，除非用户继续明确选择详情。

### 示例 5：翻页后由用户选中详情

用户目标：“看下一页，然后打开编号 SUP-037 的详情。”对话中已有仍有效的原查询参数。

第一步：复用原条件，只把 `page` 改为 2 后再次调用 `search_suppliers`。若当前页包含目标 ID，且用户已经明确指定 `SUP-037`，调用 `get_supplier_detail`：

```json
{"name":"get_supplier_detail","arguments":{"supplierId":"SUP-037"}}
```

输出与回答：详情响应的 `supplier.id` 必须仍为 `SUP-037`，只展示当前问题所需详情。停止条件：返回该 ID 的详情后结束；如果下一页没有该 ID，不把第一条或其他记录替代为目标，应说明当前页没有指定记录并停止或请用户调整查询。

### 示例 6：多条结果但用户未指定详情目标

用户目标：“查一下设备供应商，再给我看详情。”

先调用 `search_suppliers`。若结果有多条，输出足以区分的 `id/name/status` 摘要并请用户选择。此时禁止自动把 `items[0].id` 交给 `get_supplier_detail`；只有用户明确选中一条后，才用该元素的 `id` 调用详情。停止条件：用户选择前暂停；选择后回答对应详情并结束。

### 示例 7：来源失效后的恢复

用户使用场景 `urgent`，却提供了来自 `routine` 的 `purchaseTypeOptionSetId`。`get_table_procurement_policy_fields` 或 `search_suppliers` 必须失败，Agent 不应原样重试。应重新调用 `list_procurement_purchase_types`：

```json
{"name":"list_procurement_purchase_types","arguments":{"scenario":"urgent"}}
```

输出与回答：先告诉用户旧来源已失效，让用户在新选项中确认类型；再使用新 `optionSetId` 调用 `get_table_procurement_policy_fields`，并仅在获得新 `requestId` 后继续 `search_suppliers`。旧类型、旧 optionSetId 和旧 policyRequestId 全部作废。停止条件：用户未重新选择时暂停；来源恢复后只继续尚未完成的搜索步骤。

## Agent 自检清单

调用前：

- 是否已经识别用户是要选项、字段、政策、列表、翻页排序还是详情；
- 是否选择了最小 Tool 集，而不是默认执行完整链；
- 条件必填组是否完整，来源 ID 是否来自当前上游组合；
- 多条列表结果是否需要用户选择，而不是默认第一条；
- `filters` 是否是用户实际值，而不是字段元数据。

调用后：

- `isError=true` 是否被当作失败，而不是空成功；
- handoff 字段是否从正确输出路径原样传递；
- 空列表是否停止，详情 ID 是否与用户选择一致；
- 是否已经满足当前目标并及时停止；
- 最终回答是否只包含必要信息，没有泄露私有基准、路径、代码或来源证明细节。
