# Web2Skill Validation Client 重构交接

状态：`HANDOFF_READY（2026-07-17）`

本文件出现即表示 Validation Client 的 Page Context / Function / MCP / Skill / Workflow 能力模型重构、参考实现和本地门禁已经完成，可以由负责 Web2Skill 的另一个任务继续生成并验证新候选包。本文件只交接公开技术契约，不披露私有用例、Golden Tool 名称、业务字段、期望值、证据或评分细节。

## 已确定的模型

- MCP 是协议；每个验证 Case 默认由一个 MCP Server 暴露多个可独立发现和调用的 MCP Tools。
- 每个 Tool 对应一个具名、可单独测试的 Function。内部 helper 不需要暴露。
- Skill 是中文指导型知识：说明意图识别、参数收集、Tool 选择、结果传递、分支和失败处理。Agent 可以根据用户上下文跳过、增补或重新组合 Tool。
- 只有安全、因果、事务或副作用顺序必须被强制时才生成 `workflow.json`；每条约束必须声明并由 Host、MCP runtime、Function 或目标 API 中的实际 owner 执行。
- 稳定本地数据、HTTP 请求和复杂业务计算都可以成为 Tool，边界由独立业务语义和复用价值决定，不机械等于 JavaScript 函数数或 HTTP 请求数。
- 已废止“一个页面只导出一个包办完整流程的大 Tool，再由 Skill 调用它”的旧默认模型。

## 候选导出包契约

新的 Web2Skill 候选至少应按实际页面能力生成以下产物：

```text
capability-bundle.json
function-core/index.mjs
function-core/validation-receipt.json
mcp-tool/index.mjs
MCP.zh-CN.md
PAGE.md
SKILL.md
workflow.json                 # 仅存在硬约束子图时生成
capability-draft.json
preflight-report.json
approval-audit.json
live-verification.json
export-manifest.json
```

关键要求：

1. `capability-bundle.json` 声明多个独立能力、Function 映射、local/http 实现、输入输出、handoff、副作用和成功规则。
2. `function-core/index.mjs` 导出每个 Tool 对应的具名 Function；本地能力不得伪造 HTTP，HTTP 能力必须保留可验证的 method、target、binding、body/multipart 和停止条件。
3. `mcp-tool/index.mjs` 启动一个 stdio Server，一次 `tools/list` 返回该 Case 的完整 Tool 集；按 MCP `2025-11-25` 为每个 Tool 提供带业务域、可在大量 Tool 中检索和消歧的中文 `title`，以及写清业务对象、调用时机、关键输入、核心输出/handoff、HTTP 或副作用的 `description`；同时提供带字段说明的闭集 `inputSchema`、与 `structuredContent` 一致的 `outputSchema` 和准确 annotations，并支持无真实副作用的 dry-run 验证。
4. `PAGE.md` 使用中文解释页面定位、典型用户目标、页面区域、动态依赖、可用 MCP 能力、副作用、Agent 边界、非目标和推荐起点；只写页面标题、路由或控件清单不合格。只读页必须明确只读和非写入边界；写入页必须在“副作用与确认”中逐一写出每个写 Tool，并说明 Host 确认、不自动重试和结果未知时的处理。
5. `MCP.zh-CN.md` 是协议元数据的完整中文人工镜像，逐 Tool 给出标准调用消息、入参、出参、请求行为、副作用、错误、handoff 和示例；它不能代替 `tools/list` 自描述。`SKILL.md` 使用中文说明推荐组合，同时明确 Agent 的自由组合边界。
6. 需要 `workflow.json` 时，声明强制步骤、条件、token/body 绑定、确认 owner、重试规则和未知写入结果处理；只有文字说明而没有实际执行层不能通过。
7. manifest、预检、批准、live verification 和 validation receipt 必须与实际导出内容通过 hash/来源关系绑定。

## evaluator 已更新的验收行为

- 精确、顺序无关地核对完整 Tool 集，并拒绝缺失、额外和重复 Tool；同时校验每项 `title/description/inputSchema/outputSchema/annotations`，不再只比较名称。
- 把 `PAGE.md` 作为独立 `M018 / PAGE_CONTEXT` 门禁，检查中文 frontmatter、简洁度上下限、页面级语义章节、全部 Tool 的页面级关联、只读边界，以及每个写 Tool 的副作用/确认/重试边界；不与私有基线逐字比较。
- 把 `MCP.zh-CN.md` 作为独立 `M019 / MCP_DOCUMENTATION` 门禁，逐 Tool 检查调用、入参、出参、执行、错误、handoff 和示例，不再只检查文件存在。
- 按 Tool/Function 分组运行成功与失败私有向量；一个 Function 失败只产生匿名能力位置，不向候选泄露名称或业务内容。
- 支持 local 零请求、动态 query、path、完整根 JSON body 和 multipart 文件语义验证。
- 检查 MCP Tool 与具名 Function 的映射、标准 Tool 自描述、严格输入/输出 Schema、annotations、stdio 边界以及逐 Tool dry-run；非法参数必须返回 `isError=true` Tool Execution Error。
- 使用 Tool-qualified provenance 核对输入、上游 handoff、响应路径、证据和请求 binding。
- 对有副作用的子图核对 Workflow 的执行 owner、正文一致性、确认绑定、最多一次执行和不自动重试。
- 公共报告同时生成 `report.json` 和 `report.zh-CN.md`，保留逐指标 `check/passed/score/observation`、门禁和匿名 findings，但不公开私有权重。两份报告仍只允许布尔值、数值、枚举、匿名序号和固定说明；Web2Skill 不应读取 `validation/private` 或参考 PAGE/MCP/SKILL/Golden。
- “详细报告”不得加入候选文件路径、行号、JSON Pointer、hash、Tool/字段名、页面或业务文案、请求正文、源码/diff/堆栈、自由文本诊断或修复建议；即使这些信息来自 Web2Skill 自己的候选，也不得跨过匿名报告边界。

## 启动与验证入口

提供给 Web2Skill 的一键安全启动命令是：

```bash
pnpm serve
```

它会先构建，再由单一 Express 进程在 `127.0.0.1:4391` 发布构建后的前端和公开 API。`pnpm dev` 会同时启动前后端并支持热更新，但只供 Validation Client 本仓库开发，不得作为 Web2Skill 录制入口。

生成新候选后，由获准接触 Case 名称的验证端执行：

```bash
pnpm validate -- --case <case-name> --candidate <candidate-dir> --out <output-dir>
```

Web2Skill 任务只消费白名单报告，不读取私有目录来修候选。

## 已通过门禁

| 门禁 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过 |
| `pnpm test` | 10 个文件、120 个测试通过 |
| `pnpm build` | 通过；仅保留 Vite 大 chunk 非阻断警告 |
| `pnpm test:e2e` | 6/6 通过 |
| `pnpm validate:fixtures` | 8 个文件、108 个测试通过 |
| `pnpm validate:codex-smoke` | `COMPLETE` |
| PAGE/MCP/SKILL 文档契约正反例 | 9/9 通过 |
| JSON/中文报告隐私 canary | 通过 |
| Web2Skill 污染扫描 | 私有 Case/Tool/路径精确词 0 命中 |

## 给 Web2Skill 任务的下一步

1. 不再生成或沿用页面级 `operation.json` 与单一编排型 Tool。
2. 继续通过公开页面和 HTTP 行为独立发现能力；不得使用本仓库私有基准作为生成输入。
3. 按上述新导出契约生成真实候选，并交给 Validation Client CLI 评估。
4. 评估后同时读取 `report.json` 和 `report.zh-CN.md`；重点查看 `M018 / PAGE_CONTEXT`、`M019 / MCP_DOCUMENTATION`、`M009 / SKILL_CONTRACT` 以及对应 gate/finding，不能用单个总分代替逐项核对。
5. 旧模型的 `PASS / 100` 已作废。当前只确认参考端 `REFERENCE_SELF_CHECK_PASSED`；在真实新候选跑完之前，业务 Case 状态保持 `NOT_EVALUATED`。
6. 若候选失败，只依据白名单报告和公开页面证据迭代，继续保持业务信息与 Golden 隔离。
