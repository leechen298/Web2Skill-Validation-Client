# Validation Client 私有 MCP / Skill 验收索引

> 仅供 Validation Client 验证人员使用。不得发布到测试站点，不得复制到 Web2Skill 工作区，不得写入公共 evaluator 报告。

## 先回答“应该看哪个文件”

每个 Case 都有一份独立的中文 MCP 调用手册：

| 页面 / Case | 页面介绍 | MCP 调用手册 | Skill | 硬 Workflow |
| --- | --- | --- | --- | --- |
| `/table` / C001 | [`enterprise-procurement-record-search/PAGE.md`](enterprise-procurement-record-search/PAGE.md) | [`enterprise-procurement-record-search/MCP.zh-CN.md`](enterprise-procurement-record-search/MCP.zh-CN.md) | [`enterprise-procurement-record-search/SKILL.md`](enterprise-procurement-record-search/SKILL.md) | 无，全部只读 |
| `/form` / C002 | [`enterprise-procurement-request-create/PAGE.md`](enterprise-procurement-request-create/PAGE.md) | [`enterprise-procurement-request-create/MCP.zh-CN.md`](enterprise-procurement-request-create/MCP.zh-CN.md) | [`enterprise-procurement-request-create/SKILL.md`](enterprise-procurement-request-create/SKILL.md) | [`enterprise-procurement-request-create/workflow.json`](enterprise-procurement-request-create/workflow.json) |

整体人工预期见 [`EXPECTED.zh-CN.md`](EXPECTED.zh-CN.md)。

## MCP 文档、协议元数据和实现的区别

本轮按以下官方材料校准：

- [MCP 2025-11-25 Tools specification](https://modelcontextprotocol.io/specification/2025-11-25/server/tools)
- [MCP 2025-11-25 Schema reference](https://modelcontextprotocol.io/specification/2025-11-25/schema)
- [Official TypeScript SDK server guide](https://github.com/modelcontextprotocol/typescript-sdk/blob/main/docs/server.md)

| 层 | 文件 / 协议面 | 回答的问题 |
| --- | --- | --- |
| Agent 实际发现的说明 | `tools/list` | Tool 的 name/title/description/inputSchema/outputSchema/annotations 是什么？ |
| 页面级业务介绍 | `PAGE.md` | 页面解决什么问题、有哪些区域和动态依赖、Agent 可以/不可以做什么？ |
| 人工调用手册 | 每个 Case 的 `MCP.zh-CN.md` | 如何调用、入参和出参是什么、请求与错误怎样、如何验收？ |
| 机器能力契约 | `capability-bundle.json` | Function、local/http、binding、成功规则和 handoff 的基准是什么？ |
| MCP 实现 | `mcp-tool/index.mjs` | Server 实际注册和执行什么？ |
| Function 实现 | `function-core/index.mjs` | 每个 Tool 的代码入口如何校验和发请求？ |
| 私有行为向量 | `function-tests.json` | 哪些成功/失败输入必须通过或拒绝？ |
| 组合知识 | `SKILL.md` | Agent 何时选择、跳过、组合 Tool？ |
| 硬约束 | `workflow.json` | 哪些步骤、确认和 token/body binding 不能由 Agent 自由跳过？ |

`MCP.zh-CN.md` 不是 MCP 协议要求客户端自动读取的文件；它是 `tools/list` 元数据的详细中文人工镜像。因此两者必须一致。只有 Markdown 写得详细、而 `tools/list` 没有 `description/outputSchema`，仍然不合格。

## 推荐人工检查顺序

1. 先打开对应 Case 的 `PAGE.md`，判断页面定位、用户目标、页面区域、动态依赖、副作用和边界是否足以让 Agent 理解页面。
2. 再打开 `MCP.zh-CN.md`，理解逐 Tool 用途、调用和预期结果。
3. 启动该 Case 的 `mcp-tool/index.mjs`，通过 MCP Inspector 或协议 probe 执行 `initialize -> tools/list`。
4. 对照手册逐 Tool 检查 `title/description/inputSchema/outputSchema/annotations`。
5. 使用手册中的标准 `tools/call` 示例执行一次合法调用，核对 `content` 与 `structuredContent`。
6. 使用 `function-tests.json` 的非法输入验证 `isError=true`、失败停止和无自动重试。
7. 对照 `capability-bundle.json` 检查 HTTP method、URL、query/path/header/body/multipart binding 和 handoff。
8. 最后阅读 `SKILL.md`；有副作用的 Case 再核对 `workflow.json` 的 enforcement owner。

## `PAGE.md` 最低通过条件

- 中文 frontmatter 至少包含稳定 name、详细 title/description、route 和 `language: zh-CN`；
- 正文写清页面定位、用户目标、页面区域、动态依赖、可用 MCP 能力、Agent 边界、非目标和推荐起点；
- 能把页面中的每个独立 Tool 关联到一个用户目标，但不复制逐字段调用手册；
- 只读页明确“只读”和非写入边界，且不能同时声称可以创建、修改、更新、删除或写入；
- 写入页在“副作用与确认”中逐个写 Tool，且每个 Tool 分别说明副作用、Host 确认、禁止自动重试和结果未知时的停止/人工核查；
- 正文保持页面介绍粒度，过短或过长都不合格；
- 不能只写页面标题、路由或控件清单，也不能把 `PAGE.md`、`SKILL.md` 和 `MCP.zh-CN.md` 混成同一份文件。

## MCP `tools/list` 最低通过条件

- Tool 集合精确匹配，无缺失、额外或重复；
- 每个 Tool 有非空 `title` 和能指导选择的 `description`；
- `inputSchema` 是闭集 object，字段有类型、约束和 description；
- 返回 `structuredContent` 时声明对应 `outputSchema`，输出字段有 description；
- annotations 与真实副作用、幂等和闭域行为一致；
- 无参数 Tool 明确拒绝额外属性；
- 正常调用与本项目 dry-run 都符合同一 `outputSchema`；
- 输入/API/业务失败使用 Tool Execution Error，未知 Tool/畸形请求才使用 Protocol Error。

## 状态边界

本目录中的 Golden、自校验 fixture 和 evaluator 通过，只能证明 Validation Client 参考端闭环；真实 Web2Skill 候选包仍需通过黑盒录制、导出和本地评估。禁止把本目录作为 Web2Skill 生成输入，也禁止用阅读 Golden 的方式修候选。
