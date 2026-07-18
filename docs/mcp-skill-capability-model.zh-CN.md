# Web2Skill Page Context / Function / MCP / Skill 能力模型

状态：`active-design（2026-07-17）`

> 私有设计文档。不得由测试站点发布，不得复制到 Web2Skill 工作区，也不得进入公共评估报告。

## 1. 本轮校准结论

Validation Client 不再接受“一个页面生成一个已经包办完整流程的大 MCP Tool”作为默认正确答案。Web2Skill 的目标是把页面中对 Agent 有独立价值的业务能力提取出来，使 Agent 可以发现、单独调用和自由组合；Skill 提供经过验证的推荐组合知识，但不垄断 Tool 的使用方式。

本项目固定使用以下术语：

| 术语 | 项目定义 |
| --- | --- |
| MCP | Agent Host、Client 与 Server 之间进行能力发现、调用和结果交换的协议，不是某个具体业务能力。 |
| MCP Server | 通过 MCP 协议提供一组 Tools 的服务端进程。本项目每个 Case 的 Golden 默认是一个 Server、多个 Tools。 |
| MCP Tool | 通过 MCP 向 Agent 独立暴露、具有明确业务语义和稳定输入输出契约的可调用能力。 |
| Function | Tool 的代码实现入口。一个对外 Tool 必须有一个可独立测试的 Function；公共 helper 不必暴露为 Tool。 |
| Page Context | 面向 Agent 的页面级介绍，说明页面定位、用户目标、页面区域、动态依赖、能力边界和副作用，不承担逐 Tool 调用契约或任务编排。 |
| Skill | 面向用户目标的指导性知识，说明何时选择哪些 Tool、如何传值、如何处理分支、失败和结果。Agent 可以按上下文跳过、增补或重新组合只读步骤。 |
| Workflow | 对安全、因果、事务或副作用顺序的硬约束。不能只靠 Skill 文字保证，必须注明由 Host、MCP runtime、Function 或目标 API 中哪一层执行。 |

最短关系为：

```text
页面可观察证据
  -> Page Context（理解页面）
  -> 业务能力图
  -> Function（实现并可独立测试）
  -> MCP Tool（独立发现与调用）
  -> Agent 自由组合

Skill -----------------------> 推荐组合与失败处理
Workflow / runtime ----------> 强制安全、因果与副作用约束
```

## 2. Tool 划分规则

Tool 边界由业务语义决定，不机械等于 JavaScript 函数数量或 HTTP 请求数量。候选能力只有同时满足以下条件，才应独立暴露：

1. Agent 能理解它解决的独立业务问题；
2. 可以脱离完整页面流程单独调用；
3. 输入输出契约稳定，失败边界可说明；
4. 在其他用户目标或 Skill 中有复用价值；
5. 暴露后不会把纯传输 helper、解析器或 UI 状态机误当成业务能力。

因此：

```text
1 个内部函数不必等于 1 个 Tool
1 个 HTTP 路由不必等于 1 个 Tool
1 个 Tool 可以是 0、1 或多个 HTTP 请求
同一个搜索 Tool 可以由分页、排序和筛选多次调用
```

本轮 Golden 对稳定的本地业务选项仍使用 Tool，而不是只放进另一个 Tool 的 enum。原因是这些选项本身具有独立询问、展示和复用价值；输入 Schema 的 enum 可以作为额外约束，但不能替代该发现能力。若未来某段数据没有独立 Agent 价值，才可以改用 Resource 或 Schema，并必须先修改本文件和私有验收基线。

### 2.1 MCP Tool 的标准自描述契约

独立的 `MCP.zh-CN.md` 是本项目人工验收文档，不是 MCP 协议的一部分，也不能替代 Agent 实际发现到的 Tool 元数据。按照 MCP `2025-11-25`，每个 Tool 必须通过 `tools/list` 自描述：

规范依据：[MCP Tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)、[Schema reference](https://modelcontextprotocol.io/specification/2025-11-25/schema) 与 [官方 TypeScript SDK server guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/server.md)。

| 字段 | 本项目要求 |
| --- | --- |
| `name` | 唯一、稳定、1..128 字符，使用字母、数字、下划线、连字符或点 |
| `title` | 使用中文“业务域：动作 + 对象”形式，使不同 Server 中的相似 Tool 可检索、可扫描和可消歧；不能只写“查询”“提交”或重复 name |
| `description` | 详细解释业务对象、何时调用、关键输入及来源、核心输出或 handoff、HTTP/本地实现和副作用/重试边界；不能只重复 Tool 名或写一句泛化用途 |
| `inputSchema` | 有效 JSON Schema object；未声明 `$schema` 时按 2020-12，允许 SDK 显式声明兼容 dialect；字段含类型、约束和 description，required 精确，无参数时拒绝额外属性 |
| `outputSchema` | 有效 JSON Schema，描述 `structuredContent`；字段含类型与 description，正常与隔离 dry-run 结果都必须验证通过 |
| `annotations` | 明确 read-only、destructive、idempotent、open-world hints；它们是提示，不替代执行约束 |
| `execution` | 需要 task-augmented execution 时声明；当前两个 Case 不需要 |

调用必须使用标准 `tools/call.params.name + arguments`；成功结果的 `structuredContent` 必须符合 `outputSchema`，并同时在 `content` 中提供序列化文本用于兼容。未知 Tool/畸形 JSON-RPC 属于 Protocol Error；输入校验、API 和业务失败属于 `isError=true` 的 Tool Execution Error，使 Agent 能基于错误纠正参数。

Validation Client 的 `WEB2SKILL_DRY_RUN=1` 只是 evaluator 隔离扩展，不是 MCP 标准能力。它必须在网络或副作用前短路，返回仍符合该 Tool `outputSchema` 的 `{status,data}` envelope，并在 `data` 中提供 `dryRun/validatedInput/operationPolicy/operationSummary`。

### 2.2 `PAGE.md` 页面介绍契约

`PAGE.md` 不是 MCP 标准原语，而是 Web2Skill 导出包中供 Agent runtime 索引和加载的页面级上下文。runtime 可以先用 frontmatter 的 `name/title/description/route/language` 检索相关页面，再把正文作为理解页面的背景；它不能替代 MCP `tools/list`、逐 Tool 调用手册或 Skill。

每份 `PAGE.md` 至少写清：

1. 页面定位与主要业务对象；
2. 用户可以完成的典型目标；
3. 页面区域及各区域承载的信息；
4. 级联、异步、来源 ID 和状态失效关系；
5. 页面能力与 MCP Tool 的页面级对应；
6. 只读、上传、创建等副作用及确认/重试边界；
7. Agent 可以自由组合的范围、非目标和推荐起点。

`PAGE.md` 不复制逐字段 input/output Schema，也不规定唯一工作流。前者属于 MCP Tool，后者属于 Skill 或受约束 Workflow。Validation Client 不要求候选与 Golden 文案逐字一致，但会把它作为独立 `PAGE_CONTEXT` 门禁，检查 frontmatter、长度上下限、八类页面语义章节、完整 Tool 覆盖、只读页面的非写入边界，以及写入页面对每个写 Tool 的副作用、Host 确认、不自动重试和未知结果处理。

## 3. `/table`：8 个 Function / 8 个 MCP Tool

C001 使用一个 MCP Server 暴露以下 8 个 Tool：

| # | Function / Tool | 来源 | 主要输入 | 主要输出 |
| --- | --- | --- | --- | --- |
| T01 | `list_procurement_scenarios` | 本地 `scenarioOptions` | `{}` | 采购场景 `options` |
| T02 | `list_service_provinces` | 本地 `serviceProvinceOptions` | `{}` | 服务省份 `options` |
| T03 | `get_supplier_table_context` | `GET /api/workbench/context?view=table` | `{}` | 表格高级筛选元数据 |
| T04 | `list_procurement_purchase_types` | `GET /api/procurement/options/purchase-types` | `scenario` | `options` 与 `optionSetId` |
| T05 | `get_table_procurement_policy_fields` | `GET /api/procurement/policies?view=table` | 场景、类型、类型选项集 ID | 政策字段元数据与 `requestId` |
| T06 | `list_service_cities` | `GET /api/service-locations/cities` | 省份 | 城市集合与 `optionSetId` |
| T07 | `search_suppliers` | `GET /api/suppliers` | 搜索、筛选、分页、排序及必要来源 ID | 供应商列表、总数和分页 |
| T08 | `get_supplier_detail` | `GET /api/suppliers/:id` | `supplierId` | 单个供应商详情 |

T07 是一个可重复调用的搜索能力。初始列表、组合查询、翻页和排序是同一 Tool 的不同参数，不得为了复刻一次录制而拆成 `initial/search/sort` 三个 Tool。T08 的 ID 可以来自 T07，也可以来自用户已经持有的合法供应商 ID；Skill 推荐从搜索结果继续读取详情，但不把这个顺序写死在 Tool 内。

C001 使用指导型 Skill，不建立强制 Workflow。八项能力均为只读；Agent 可以只查询政策、只列出城市、直接搜索，或在已有有效来源 ID 时跳过重复发现。来源 ID 与场景、类型、省份的匹配仍由 Function 和目标 API 校验，不能只靠 Skill 说明。

表格高级筛选中的 Upload 由独立 `UI_MATRIX` 录制覆盖，不计入 C001 的 8 Tool 正式查询包；如果以后把附件筛选纳入 C001，就必须新增或复用上传 Tool，并同步修改 Tool 数量、Skill、操作指南和 evaluator。

## 4. `/form`：9 个 Function / 9 个 MCP Tool

C002 使用一个 MCP Server 暴露以下 9 个 Tool：

| # | Function / Tool | 来源 | 主要输入 | 主要输出 |
| --- | --- | --- | --- | --- |
| F01 | `list_procurement_scenarios` | 本地 `scenarioOptions` | `{}` | 采购场景 `options` |
| F02 | `get_base_application_fields` | 本地 `baseApplicationControls` | `{}` | 采购申请区 18 类字段元数据 |
| F03 | `get_organization_profile_fields` | `GET /api/workbench/context?view=form` | `{}` | 组织合作档案 18 类字段元数据 |
| F04 | `list_procurement_purchase_types` | 采购类型接口 | `scenario` | `options` 与 `optionSetId` |
| F05 | `list_procurement_departments` | 申请部门接口 | 场景、类型、类型选项集 ID | `options` 与部门 `optionSetId` |
| F06 | `get_form_procurement_policy_fields` | 表单政策接口 | 场景、类型、部门及两级选项集 ID | 专项要求 18 类字段元数据与 `requestId` |
| F07 | `upload_procurement_attachment` | `POST /api/uploads` | 文件名、媒体类型、base64 内容 | 可写入表单的附件 token |
| F08 | `validate_procurement_request` | `POST /api/procurement-requests/validate` | 完整结构化 `request` | `valid/result/checkId` |
| F09 | `create_procurement_request` | `POST /api/procurement-requests` | 与校验时相同的 `request` 和 `validationCheckId` | 创建回执 |

F02、F03、F06 返回的是字段、合法选项、默认值和约束元数据，不是用户的申请正文。Agent 必须根据用户意图填写结构化 `request`；不得把整个元数据响应直接提交为业务值。

F07 不接收任意本机 `filePath`。Golden 使用 `{fileName, mediaType, contentBase64}`，在解码前后校验文件名、媒体类型和 262144 字节上限，避免 MCP Server 获得任意文件读取能力。选择和发送文件前需要动作时确认。

F08 与 F09 接收完整的 `ProcurementRequest` 领域对象，不把 54 个可编辑字段继续硬编码在 Function 内，也不把完整请求藏进一个只有六个表面参数的大 Tool。`request` 是领域参数，不是无语义的 `{input:{...}}` 包装。

## 5. `/form` 的 Skill 与硬 Workflow

C002 采用“指导型 Skill + 受约束写入子图”的混合模型。

指导型 Skill 允许以下自由组合：

- 用户只询问场景、字段或政策时，只调用对应只读 Tool；
- F02 与 F03 可以并行获取；
- 用户已有仍有效的上游结果时，可以从下游继续；
- 没有附件时跳过 F07；
- 只有用户明确要求创建时，才进入 F08/F09 写入子图。

受约束子图为：

```text
完整 request
  -> F08 validate
  -> 展示目标、摘要、副作用和不重试规则
  -> Host 取得与 requestDigest + checkId 绑定的本次用户确认
  -> F09 create 一次
```

硬约束及执行层如下：

| 约束 | 执行层 |
| --- | --- |
| 类型必须属于当前场景返回集合，类型选项集 ID 必须同源 | F05 Function + 目标 API |
| 部门与两级选项集、政策请求 ID 必须同源 | F06/F08 Function + 目标 API |
| 正文符合三组元数据，顶层标题/金额与 base section 一致 | F08/F09 Function；目标 API 负责最终 Schema 与来源 ID |
| 附件 token 来自已批准上传且满足每区 maxFiles | MCP session/runtime + F08/F09 Function |
| create 的正文与 validate 正文完全一致，checkId 来自该次 validate | F09 Function + 目标 API 的正文摘要校验 |
| 用户确认必须发生在副作用前，且绑定目标、正文摘要和 checkId | Agent Host/runtime；禁止用 `confirmed=true` 参数伪造 |
| create 最多一次，不自动重试；超时/断连报告副作用未知 | F09 Function + MCP runtime + Skill 失败处理 |

Skill 文字不能替代这些机器约束；Workflow 声明也必须标出真正的 enforcement owner。确认是 Host 行为，MCP Server 不得声称自己仅凭一个布尔参数已经获得用户确认。

## 6. Golden 与 evaluator 的新验收对象

每个 Case 的私有基准必须从“单 operation / 单 tool”升级为能力包，至少包含：

```text
capability-bundle.json         # 多能力声明；local 或 http implementation
function-core/index.mjs        # 每个 Tool 对应一个具名 Function
function-tests.json            # 按 toolName/functionName 分组的成功与失败向量
mcp-tool/config.json           # 一个 Server 的 tools[]、annotations 与运行边界
mcp-tool/index.mjs             # 一次 tools/list 发现全部 Tool
MCP.zh-CN.md                   # 中文逐 Tool 契约
PAGE.md                        # 中文页面级业务介绍与 Agent 边界
SKILL.md                       # 中文指导型 Skill
workflow.json                  # 仅有硬约束子图的 Case 必需
```

evaluator 必须验证：

1. Tool 集合精确匹配，而不是 `tools/list` 长度固定为 1；
2. 每个 Tool 都有同名或显式映射的 Function，并能独立执行私有向量；
3. 本地 Tool 在 dry-run/live mock 中都不制造虚假 HTTP；
4. HTTP Tool 的 method、target、binding、输出和失败停止分别正确；
5. Page Context 能独立说明页面定位、用户目标、区域、动态依赖、全部能力、副作用与边界，且不退化为标题或控件清单；
6. Skill 引用的 Tool 都存在，但不要求 Skill 把所有 Tool 固定串成唯一顺序；
7. 受约束 Workflow 中的 token binding、正文一致性、确认 owner 与最多一次创建均有实际执行层；
8. 公共报告只暴露匿名位置和闭集失败类型，不泄露 Tool 名、字段、值、业务文案或能力数量对应的业务含义。

## 7. 旧基线作废

以下旧结论自本文件启用起失效：

- C001 的 `search_supplier_catalog` 单 Tool Golden；
- C002 的 `create_procurement_request` 单 Tool Golden；
- “C001 8 个 HTTP 步骤 = 1 个 MCP Tool”的人工口径；
- “C002 6 个 HTTP 步骤 = 1 个 MCP Tool”的人工口径；
- 基于上述单 Tool fixture 得到的 C001/C002 `PASS / 100`。

旧实现仍可作为迁移前证据查看，但不得继续标记为当前 PASS。只有多 Tool Golden、自校验、候选 fixture、evaluator、中文文档和真实 Agent 验证全部按新模型通过后，才能生成新的完成快照。
