# Web2Skill 多能力 MCP / Skill 私有人工验收规格

> 私有基准：只供 Validation Client 维护者审核。不得由 HTTP 服务发布，不得复制到 Web2Skill 工作区，不得进入 Codex 评分输入或公共报告。

## 1. 当前基线状态

当前状态：`REFERENCE_SELF_CHECK_PASSED / CANDIDATE_NOT_EVALUATED（2026-07-17）`。

2026-07-16 的 C001/C002 `PASS / 100` 针对的是已经废止的“一个页面对应一个编排型 MCP Tool”基线：C001 把 8 个页面步骤藏进 `search_supplier_catalog`，C002 把 6 个页面步骤藏进 `create_procurement_request`。它们在 MCP 协议上可运行，但不符合 Web2Skill 提取、独立暴露和重新组合页面能力的产品目标。

本文件规定的多能力 Golden、Page Context、Function、MCP、Skill、Workflow、fixture 和 evaluator 已完成参考端自校验，因此旧基线替换工作已经结束；但真实 Web2Skill 新候选尚未评估。当前口径为：

- 旧结果只作为历史证据，不计入当前完成状态；
- 参考端状态为 `REFERENCE_SELF_CHECK_PASSED`，不再使用 `SUPERSEDED_PENDING_REBASE`；
- Web2Skill 候选状态是 `NOT_EVALUATED`，不是候选 `FAIL`；
- 不得再次宣称 C001/C002 `PASS` 或 `100`。

## 2. 验收对象与定义

完整正确性链为：

```text
页面公开业务证据
  -> PAGE.md（页面级业务理解）
  -> capability-bundle.json（能力图）
  -> 逐 Tool Function（实现）
  -> 一个 MCP Server 的 tools[]（独立暴露）
  -> 中文指导型 SKILL.md（推荐组合）
  -> 可选 workflow.json（硬约束子图）
  -> evidence / preflight / approval / live / manifest（证明链）
```

本项目定义：

- MCP 是协议，不是 Tool、Server 或 Skill 的别名；
- MCP Server 是一组 Tools 的承载进程；
- MCP Tool 是 Agent 可独立发现和调用、具有稳定业务语义的能力；
- Function 是 Tool 的代码实现入口；每个 Tool 必须映射一个可独立测试的具名 Function；
- Page Context 是 `PAGE.md` 中面向 Agent 的页面级业务介绍，说明页面定位、用户目标、区域、动态依赖、副作用和边界；
- Skill 是指导性任务知识，Agent 可以根据用户目标跳过、补充或重新组合 Tool；
- Workflow 是必须由 Host、runtime、Function 或目标 API 强制执行的因果、安全或副作用约束。

Tool 不是按内部函数或请求数量机械划分。`readJson`、Header 构造、数据规范化、watch、AbortController 和 UI loading 都不是 Tool。稳定本地选项在本轮因具有独立询问和复用价值而是 Tool；Schema enum 可以补充约束，不能替代它们。

## 3. 通用人工审核顺序

1. 先核对中文 `PAGE.md` 是否能让 Agent 独立理解页面定位、用户目标、页面区域、动态依赖、可用能力、副作用、边界与推荐起点；只写标题、路由或控件清单不得通过。只读页必须明确只读和非写入边界且不能出现相反陈述；写入页必须按每个写 Tool 分别说明副作用、Host 确认、禁止自动重试和结果未知时的人工核查。
2. 核对页面候选能力是否都有 `Tool / Resource / Schema / 不暴露` 决策和理由。
3. 核对 `capability-bundle.json` 的能力集合、local/http 类型与 handoff。
4. 核对每个 Tool 是否有一个具名 Function、独立输入输出和成功/失败向量。
5. 真实启动 MCP，确认 `tools/list` 是精确完整集合，无缺失、重复或额外大 Tool；每项 title 必须包含足以跨 Server 消歧的业务域和动作，description 必须写清业务对象、调用时机、关键输入、核心输出/handoff、HTTP 或副作用；同时有带字段说明的闭集 `inputSchema`、匹配 `structuredContent` 的 `outputSchema` 和准确 annotations；逐 Tool 进行 direct-arguments dry-run，非法参数必须返回 `isError=true`。
6. 核对中文 `MCP.zh-CN.md` 与中文 `SKILL.md`；MCP 文档必须逐 Tool 写清标准调用、入参、出参、请求、错误、dry-run、handoff 和示例，并与 `tools/list` 元数据一致；Skill 必须逐 Tool 写清调用时机、输入来源、输出用途、handoff、跳过/停止、副作用与失败处理，同时支持最小调用与自由组合，不能退化成固定大流程。
7. 若存在 `workflow.json`，核对每项 guard 的 enforcement owner 和可执行证据；只有文案没有门禁不得通过。
8. 最后核对 evidence、preflight、approval、live verification 和 manifest 的来源及 hash 绑定。

代码格式、变量名和描述措辞可以不同；Tool 集合、业务语义、输入输出、副作用、handoff、失败停止和安全约束不能改变。

## 4. C001：供应商目录能力包

### 4.1 Server 与 Tool 集合

C001 是一个 stdio MCP Server、8 个只读 Tool、1 个中文指导型 Skill，不使用约束型 Workflow。

| # | Tool / Function | 实现 | 输入 | 最小输出 | 独立用途 |
| --- | --- | --- | --- | --- | --- |
| 1 | `list_procurement_scenarios` | local，0 HTTP | `{}` | `options[]` | 单独询问合法采购场景 |
| 2 | `list_service_provinces` | local，0 HTTP | `{}` | `options[]` | 单独询问服务省份 |
| 3 | `get_supplier_table_context` | 1 GET，`view=table` 固定 | `{}` | `requestId/view/profile[]` | 读取高级筛选字段元数据 |
| 4 | `list_procurement_purchase_types` | 1 GET | `scenario` | `options[]/optionSetId` | 查询当前场景的采购类型 |
| 5 | `get_table_procurement_policy_fields` | 1 GET，`view=table` 固定 | `scenario/purchaseType/purchaseTypeOptionSetId` | `policies[]/requestId` | 查询当前组合的政策字段 |
| 6 | `list_service_cities` | 1 GET | `serviceProvince` | `cities[]/optionSetId` | 查询当前省份的服务城市 |
| 7 | `search_suppliers` | 1 GET | 搜索、筛选、分页、排序及必要来源 ID | `items[]/total/page/pageSize` | 初始列表、组合搜索、翻页或排序 |
| 8 | `get_supplier_detail` | 1 GET | `supplierId` | `supplier` | 读取已知供应商详情 |

八个 Tool 的 annotations 均为 `readOnlyHint=true`、`destructiveHint=false`、`idempotentHint=true`，认证为 none。local Tool 的 dry-run `stepCount=0`、`methods=[]`、`targetOrigins=[]`；HTTP Tool 的 dry-run 只描述本 Tool 自己的请求，不得重现旧的整页 8 步摘要。

### 4.2 C001 handoff

能力包至少声明以下可选跨 Tool handoff：

- Tool 4 的 `optionSetId` -> Tool 5/7 的 `purchaseTypeOptionSetId`；
- Tool 5 的 `requestId` -> Tool 7 的 `policyRequestId`；
- Tool 6 的 `optionSetId` -> Tool 7 的 `serviceCityOptionSetId`；
- Tool 7 的 `items[].id` -> Tool 8 的 `supplierId`。

handoff 是推荐的数据来源契约，不表示 Agent 每次都必须从头执行。若 Agent 已持有仍有效的 token 或供应商 ID，可以直接调用下游；但 Function 和目标 API 必须验证 token 与当前组合相符。Tool 不得在内部偷偷重新获取所有上游数据，也不得写死来源 ID。

### 4.3 `search_suppliers` 边界

`search_suppliers` 同时覆盖初始列表、普通筛选、组合筛选、分页和排序。它不得被拆成只服务一次录制的 `load_initial_suppliers`、`search_suppliers`、`sort_suppliers` 三个重复 Tool。

只要带采购场景或类型，就必须同时提供合法的场景、类型、类型选项集 ID 和政策请求 ID；只要带服务省份或城市，就必须同时提供合法的省份、城市和城市选项集 ID。响应至少包含列表、总数和分页；空列表是合法查询结果，不得自动请求 `/suppliers/undefined`。

### 4.4 C001 指导型 Skill

Skill 至少覆盖：

- 意图路由：列场景、列省份、列城市、看政策、搜供应商、看详情分别使用哪个 Tool；
- 标准组合搜索的推荐顺序和三项来源 ID 传递；
- 用户只问城市、政策或已知 ID 详情时不运行整条链；
- 已有仍有效输入时可以跳过发现步骤；
- 分页和排序继续调用同一个 `search_suppliers`；
- 上游失败、token 不匹配、空结果和详情不存在时停止，不编造值；
- 全部能力只读，不请求写入确认，不自动扩大到录制外副作用。

Skill 若只写“调用某个大 Tool”，或强制每次依次调用全部 8 个 Tool，应判失败。

## 5. C002：采购申请能力包

### 5.1 Server 与 Tool 集合

C002 是一个 stdio MCP Server、9 个 Tool、1 个中文指导型 Skill，并包含一个受约束创建 Workflow。

| # | Tool / Function | 实现 | 输入 | 最小输出 | 副作用 |
| --- | --- | --- | --- | --- | --- |
| 1 | `list_procurement_scenarios` | local，0 HTTP | `{}` | `options[]` | read |
| 2 | `get_base_application_fields` | local，0 HTTP | `{}` | 18 类 `controls[]` | read |
| 3 | `get_organization_profile_fields` | 1 GET，`view=form` 固定 | `{}` | `requestId/view/profile[]` | read |
| 4 | `list_procurement_purchase_types` | 1 GET | `scenario` | `options[]/optionSetId` | read |
| 5 | `list_procurement_departments` | 1 GET | `scenario/purchaseType/purchaseTypeOptionSetId` | `options[]/optionSetId` | read |
| 6 | `get_form_procurement_policy_fields` | 1 GET，`view=form` 固定 | 场景、类型、部门、两个选项集 ID | `policies[]/requestId` | read |
| 7 | `upload_procurement_attachment` | 1 multipart POST | `fileName/mediaType/contentBase64` | `token/fileName/mediaType/size/status` | create-like upload |
| 8 | `validate_procurement_request` | 1 JSON POST | 完整 `request` | `valid/result/checkId` | read-only validation |
| 9 | `create_procurement_request` | 1 JSON POST | 同一完整 `request` 与 `validationCheckId` | `receiptId/status/createdAt` | create |

前 6 项和 Tool 8 为 read-only、idempotent；Tool 7/9 为非 read-only、不得自动重试。Tool 9 为 `idempotentHint=false`。所有 Tool 认证为 none，仅允许批准的本地 origin。

### 5.2 元数据与正文

Tool 2、3、6 返回三组各 18 类控件的字段、选项、默认值和约束。它们是元数据，不是申请正文。

Tool 8/9 必须接收完整结构化 `request: ProcurementRequest`，包括：

- 顶层场景、类型、标题、申请人、部门、金额；
- `selectionContext` 中类型选项集、部门选项集和政策请求 ID；
- `sections.baseApplication`；
- `sections.organizationProfile`；
- `sections.scenarioRequirements`。

不得继续只暴露六个参数并把另外 54 个可编辑字段固化在 Function 内。`request` 是明确的领域对象，不属于禁止的无意义 `input` 包装。顶层 `requestTitle/estimatedAmount` 必须与 `sections.baseApplication` 中对应值一致。

### 5.3 上传 Tool

Tool 7 只接收 `fileName`、允许的 `mediaType` 和 `contentBase64`，不得接收或读取任意本机 `filePath`。解码后的文件必须为 1..262144 字节，文件名必须是 basename 且 1..120 字符，媒体类型只允许 `text/plain`、`application/pdf`、`image/png`。

选择和发送文件前由 Host 取得动作时确认。成功 token 才能进入三个 section 的附件数组，并受各自 `maxFiles` 约束。标准无附件创建路径可以跳过该 Tool；浏览器上传证据来自独立 UI_MATRIX Recording。

### 5.4 C002 handoff

能力包至少声明：

- Tool 4 `optionSetId` -> Tool 5/6 及 request 的 `purchaseTypeOptionSetId`；
- Tool 5 `optionSetId` -> Tool 6 及 request 的 `departmentOptionSetId`；
- Tool 6 `requestId` -> request 的 `policyRequestId`；
- Tool 7 `token` -> request 三组允许的附件字段；
- Tool 8 `checkId` -> Tool 9 `validationCheckId`。

跨 Tool token 必须显式出现在输入输出契约中，不能继续藏在单个大 Tool 的 prior-response 内部。

### 5.5 指导型 Skill

Skill 必须允许 Agent：

- 只列场景或字段，不创建；
- 并行读取基础字段和组织字段；
- 按场景、类型和部门读取政策；
- 无附件时跳过上传；
- 仅校验完整申请而不创建；
- 用户明确要求创建时才进入受约束子图。

Skill 还要说明元数据不是正文、token 失效条件、输入修改后的重新校验、附件确认、输出解释和失败处理。它不得把 9 个 Tool 重新包成一个固定顺序的大调用。

### 5.6 受约束创建 Workflow

创建子图固定为：

```text
validate_procurement_request(request)
  -> 显示本地目标、正文摘要、附件数、只创建一次和不自动重试
  -> Host 取得与 target + requestDigest + checkId 绑定的本次确认
  -> create_procurement_request(request, validationCheckId) 一次
```

必须证明：

1. Tool 8 的 `selectionContext` 三项来自当前组合，三组正文满足对应元数据；
2. 申请任一字段变化后旧 `checkId` 和旧确认立即失效；
3. Tool 9 请求正文与 Tool 8 正文 canonical-equal；
4. `X-Validation-Check-Id` 来自 Tool 8，不写死、不由布尔 `confirmed` 代替；
5. 确认由 Agent Host/runtime 在副作用前执行，MCP Server 不伪造用户确认；
6. create 只调用一次；409、5xx、超时或断连不得自动重试；
7. 副作用结果不确定时报告“未知”，要求人工核查，不能报告成功。

Workflow JSON、Function 私有向量、MCP annotations、Skill 失败处理和页面/API 测试必须共同证明这些约束。只有 Workflow 文案或 `confirmed=true` 参数不得通过。

## 6. 自动验证与人工验证边界

| 项目 | 自动验证 | 人工解释 |
| --- | --- | --- |
| 能力包 Schema 与 handoff | 确定性解析和集合比较 | 仍需判断能力边界是否具有业务意义 |
| Function | 逐 capability 隔离向量、精确 HTTP mock、local 零请求 | 证明 Function 行为，不证明真实业务站点 live |
| MCP Server | 真实 stdio initialize、精确 tools/list、标准 Tool 元数据、逐 Tool dry-run/非法输入 `isError=true` | 证明 Agent 实际可发现的说明和 dry-run，不产生真实副作用 |
| Skill | 多 Tool 引用、章节和安全静态契约 | 仍需人工判断陌生 Agent 是否能自由组合 |
| Workflow | Schema、binding、guard 与对应向量/门禁 | 用户确认仍由 Host 证据证明 |
| live verification | 结构和 hash | 必须区分独立证据与候选自报 |

`PAGE.md`、`MCP.zh-CN.md` 与 `SKILL.md` 必须分别作为候选门禁，而不是只检查文件存在：`M018 / PAGE_CONTEXT` 负责页面介绍，`M019 / MCP_DOCUMENTATION` 负责逐 Tool 人工手册，`M009 / SKILL_CONTRACT` 负责组合知识。公共 JSON 和中文报告必须保留这三项的匿名结果与闭集 failure coordinate，但不得公开私有权重或任何页面/Tool/字段/代码内容。

公开 findings 只能使用产物、检查、闭集原因和可选 `subject_index/behavior`。`subject_index` 可以表示私有 Tool、Function、Workflow step 或行为向量的位置，但不得出现 Tool 名、字段名、URL、业务值或正确答案。

## 7. 最终人工签字模板

```text
能力覆盖：页面候选能力是否全部有 Tool/Resource/Schema/不暴露决策及理由？
Function：每项 Tool 是否一一映射具名 Function，并通过成功/失败向量？
MCP Server：tools/list 是否为精确全集，每个 Tool 是否有可用的 title/description/inputSchema/outputSchema/annotations，是否仍有隐藏整页流程的大 Tool？
逐 Tool：输入、输出、annotations、副作用、错误和独立调用是否正确？
Skill：是否为中文指导知识，支持最小调用与 Agent 自由组合？
Workflow：硬顺序是否有真实 enforcement owner，而非只靠 Skill 文案？
证明级别：哪些是静态、隔离运行、真实 live 或候选自报？
最终状态：旧基线、Golden 自校验、候选 fixture、真实 Web2Skill 导出分别是什么状态？
```

只有真实 Web2Skill 新导出包完成全链评估并通过后，才能把 Case 从 `CANDIDATE_NOT_EVALUATED` 更新为 `CANDIDATE_TESTED / PASS`。
