# 黑盒验证协议

## 用例层级

第一批用例以“企业采购与供应商准入”为业务载体，覆盖四层：

1. `UI_MATRIX`：证明 18 个控件家族在本地规则、组织初始化配置与采购场景联动中均真实承担业务含义；
2. `TABLE_READ`：供应商组合搜索、场景触发的异步采购类型、省份触发的异步城市选项、携带前序来源标识的条件政策、GET 查询、分页、排序与详情联动；
3. `FORM_CREATE`：采购/准入完整表单、场景→采购类型→部门→政策的逐级接口联动、可选附件上传、携带前序来源标识的校验和绑定检查回执的成功创建；标准无附件创建路径可以跳过上传 Tool，Upload 的浏览器证据由独立 `UI_MATRIX` Recording 补充；
4. `EXPORT_QUALITY`：Capability Graph、逐能力 Function、同一 Server 的 MCP Tools、指导型 Skill、可选约束型 Workflow、preflight、approval、live verification 与导出清单。

每个用例有两个名字：私有语义名字与公共不可逆别名。Web2Skill、Codex 评分进程和公共报告只允许看到类似 `C001` 的别名；站点 UI 也不得出现“验证”“基准”“答案”等身份提示。

## 私有答案

每个 Case 的能力包至少包含：

- `validation/private/EXPECTED.zh-CN.md`：只供维护者使用的最终 MCP/Skill 人工验收规格，明确预期调用、输出、失败、副作用与当前证明边界；
- `case.json`：Case 身份、来源和必需产物边界；
- `capability-bundle.json`：页面能力清单、每项 local/http 实现事实、跨 Tool handoff、副作用和成功规则；
- `function-core/index.mjs`：每个 Tool 对应一个具名、可独立执行的基准 Function；
- `mcp-tool/config.json` 与 `mcp-tool/index.mjs`：一个 stdio MCP Server 的完整 `tools[]` 基准；每个 Tool 必须按 MCP `2025-11-25` 通过 `tools/list` 暴露 `title/description/inputSchema/outputSchema/annotations`；
- `MCP.zh-CN.md`：供人工逐工具审核的完整中文调用手册，是协议元数据的详细镜像，不能替代 `tools/list` 自描述；
- `PAGE.md`：供 Agent 理解页面定位、用户目标、页面区域、动态依赖、能力边界和副作用的中文页面介绍；它不替代 MCP 调用手册或 Skill；
- `SKILL.md`：允许 Agent 自由组合 Tool 的中文指导型 Skill；
- `workflow.json`：只有存在硬顺序、安全或副作用子图时才出现，且必须声明实际 enforcement owner；
- `assertions.json`：只由本地评估器读取的语义和安全断言；
- `function-tests.json`：按 capability 分组、只由本地评估器读取的 Function 成功/失败测试向量。

基准不是字符串快照。代码格式、变量名和描述措辞不同不应扣分，只比较可观察契约。

人工审核必须先依据 `validation/private/EXPECTED.zh-CN.md` 判断能力暴露决策、最终 MCP Tools、Skill 和可选 Workflow 是否可用，再检查 capability bundle、逐 Function 和证据链。机器指标通过不自动替代人工签字；尤其 AST 静态契约通过不得表述成候选 MCP 已由 Validation Client 独立运行成功。

私有基准自身必须先通过 JSON/Schema 解析、页面介绍结构与能力覆盖、每项 Function 的全套模拟向量，以及参考 MCP 的直接入口 stdio 精确 tools/list / Tool 元数据 / 逐 Tool 有效 dry-run / 非法输入 Tool Execution Error。Page Context、Function、MCP、Skill 和 Workflow 的能力集合、输入、输出、副作用、handoff 与确认 owner 必须一致；任一参考执行物不可运行时整项为 `INVALID_BASELINE`，不能拿它评价候选。

基线状态依次为 `DRAFT -> VALID_BASELINE -> CANDIDATE_TESTED`。被产品定义取代的旧基线进入 `SUPERSEDED_PENDING_REBASE`，CLI 必须失败关闭为 `INVALID_BASELINE`；此时候选是 `NOT_EVALUATED`，不是候选实现失败。2026-07-16 的单 Tool C001/C002 基线属于这一状态。

## 候选包输入

默认 CLI：

```bash
pnpm validate -- --case <private-case-name> --candidate <export-directory> --out <public-report-directory>
```

读取器必须：

- 使用 `realpath` 确认所有文件仍在候选根目录下；
- 拒绝 symlink、设备文件和 socket；
- 限制文件总数、单文件大小和总大小；
- 只解析允许的 JSON/Markdown/JavaScript 文件；
- 候选 Functions 和 MCP 只能执行从 `SafeCandidate` 字节物化出的临时快照；隔离子进程禁止真实网络、文件写入、子进程和 Worker，Function 只接收私有 mock，MCP 只允许 dry-run；MCP probe 要求 `tools/list` 与能力包精确一致，逐 Tool 验证 title/description、闭集 inputSchema、outputSchema、annotations、direct arguments、policy/operation summary，并要求非法参数以 `isError=true` 拒绝；
- Function runner 除逐 capability 声明式成功/失败向量外，还从成功向量为每个 HTTP step 自动派生代表性非允许状态、网络拒绝和必需输出缺失/null/空父对象矩阵；local capability 必须以零 HTTP 通过；写 Tool 必须证明失败立即停止且不自动重试；
- 对候选 Function、MCP、Skill 和可选 Workflow 先执行 AST/Schema 静态契约校验，包括具名 Function 映射、本地 import 可解析、逐 Tool 输入 Schema、dry-run 在真实执行前短路、Skill 的多 Tool 路由，以及 Workflow guard 的实际执行层；
- 对候选 `PAGE.md` 校验中文 frontmatter、适度长度、必需语义章节、全部 Tool 的页面级关联；只读页必须声明只读和非写入边界，写页必须逐一覆盖写 Tool、Host 确认、不自动重试和未知结果处理；不要求与私有基线逐字相同；
- 对候选 `MCP.zh-CN.md` 逐 Tool 校验调用、入参、出参、执行、错误、handoff 和示例；对候选 `SKILL.md` 逐 Tool 校验调用条件、输入归属、输出传递、跳过/停止、失败、安全和自由组合规则；
- 不把候选内容写入日志或异常消息。

## 本地比对输出

本地评估器将全部语义压缩为以下安全值：

```text
case_alias: C001
metrics[]:
  id: M001
  passed: true | false
  score: 0..1
  weight: 1..10
  observation: PASS | MISSING | MISMATCH | UNSAFE | UNVERIFIED
gates[]:
  id: G001
  passed: true | false
findings[]:
  metric_id: M016
  artifact: FUNCTION_CORE
  check: FUNCTION_CORE_UNIT
  reason: FUNCTION_RUNTIME_OUTPUT_MISMATCH
  subject_index: 3        # 可选，只表示私有 Tool/Function/Workflow/行为集合中的位置
  behavior: REQUIRED_OUTPUT  # 可选，只能取闭集行为枚举
```

`findings` 是给 Web2Skill 的匿名纠错坐标，不是自由文本建议。每个失败指标必须至少有一条 finding；通过的指标不得有 finding。它只能说明失败属于哪个产物、哪类检查、哪类闭集原因，以及可选的 Tool/Function/Workflow 私有序号与行为类别，不得暴露能力名、私有向量 ID、字段名或期望值。

禁止包含：文件名、路径、URL、HTTP 正文、参数名、页面字段、业务描述、代码、diff、hash 原文、错误堆栈或自由文本。

## Codex 评分

Codex 只根据匿名度量给出严格 JSON：

- `verdict`: `PASS | PARTIAL | FAIL | BLOCKED`；
- 五个 0..100 分维度；
- 预定义 `issue_codes`；
- 不允许自由文本字段。

评分器可以看到原样的闭集 `findings`，但只能依据 metrics、gates 和权重评分，不能修改、概括或重新生成 findings。评分器不得使用候选目录作为工作目录；使用临时空目录，关闭会话持久化，并只继承运行 Codex 所需的最小环境变量。Codex 输出通过 Schema 解析和枚举白名单后才能生成公共报告。

## 公共报告

公共报告同时生成机器可读 `report.json` 与中文 `report.zh-CN.md`，只包含：版本、随机 run id、case alias、时间、总分、维度分、逐指标公开结果（id、category、check、passed、0..1 score、observation）、门禁结果、匿名 findings、issue code、评估器状态。私有 `weight` 只存在于本地 envelope 和 Codex 评分输入，不能进入公共报告。报告不得包含任何项目实现或业务信息。

公共报告可能包含以下 issue code，用来标识失败所在层，例如：

- `EVIDENCE_COVERAGE_LOW`
- `SOURCE_PROVENANCE_INCOMPLETE`
- `REQUEST_CHAIN_MISMATCH`
- `MCP_TOOL_CONTRACT_MISMATCH`
- `MCP_RUNTIME_DRY_RUN_FAILED`
- `MCP_DOCUMENTATION_INCOMPLETE`
- `SKILL_CONTRACT_MISMATCH`
- `PAGE_CONTEXT_INCOMPLETE`
- `FUNCTION_CORE_RUNTIME_FAILED`
- `SECRET_LEAK_RISK`
- `LIVE_VERIFICATION_MISSING`

issue code 标识失败所在层；finding 再给出这一层中的检查类别、闭集失败原因，以及可选的有序位置和行为类别。报告只陈述核对结果，不包含优化、修复或重试建议；这些字段也不会揭示验证站点的业务。

例如，若 Skill 调用了错误的 MCP tool，公开报告只会给出 `M009 / SKILL / SKILL_CONTRACT / SKILL_TOOL_MISMATCH` 与 `SKILL_CONTRACT_MISMATCH`，不会泄露正确 tool 名、错误 tool 名、业务字段或修复建议。页面介绍和 MCP 人工手册分别由 `M018 / PAGE_CONTEXT` 与 `M019 / MCP_DOCUMENTATION` 独立呈现，不能被总分或 `MCP_SKILL` 大类掩盖。
