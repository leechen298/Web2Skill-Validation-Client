# Web2Skill Validation Client agent rules

本仓库是 Web2Skill 的独立黑盒验证端，不是 Web2Skill 的子模块、fixture 或实现后门。

## 开工入口

依次阅读：

1. `docs/README.zh-CN.md`
2. `validation/private/README.zh-CN.md`（仅 Validation Client 验证人员）
3. `docs/web2skill-validation-handoff.zh-CN.md`
4. `docs/architecture.zh-CN.md`
5. `docs/validation-protocol.zh-CN.md`
6. `docs/mcp-skill-capability-model.zh-CN.md`
7. `docs/codex-computer-use-guide.zh-CN.md`

## 不可突破的边界

- 不从 Web2Skill 仓库导入源码、类型或内部测试工具。
- Web2Skill 只能看到测试站点的浏览器行为、公开 HTTP 接口和最终脱敏报告。
- 页面可以有完整业务语义，但所有公开数据必须是合成数据；禁止使用真实客户、供应商、订单、人员、联系方式、凭证或内部经营规则。
- 基准答案、用例目录、内部比对明细与 Codex 评估输入不得复制到 Web2Skill 工作区。
- 发送给 Codex 的评估输入只能包含布尔值、数值、枚举和不可逆用例别名；不得包含候选代码、基准代码、业务文案、URL、字段名、请求/响应正文或文件内容。
- 对外报告使用严格白名单 Schema；不得包含自由文本、路径、代码片段、页面文案或业务含义。
- 没有真实运行的检查不得写成通过；Codex 不可用时评估必须显式失败，不得伪造模型评分。
- 浏览器操作优先使用可访问性元素，每次动作后重新读取页面状态；登录、上传、提交等动作按操作时风险单独确认。
- 任何测试页面的控件、筛选语义、联动行为或 HTTP 请求链变更，必须在同一回合同步更新 API/E2E、受影响的 `validation/private` case/capability bundle/Function/MCP/Skill/Workflow，以及 `docs/codex-computer-use-guide.zh-CN.md`；不影响某项时要留下可核验的理由。
- 默认模型是“一个 Case 一份中文 `PAGE.md` 页面介绍、一个 MCP Server、多个可独立组合的 Tool、每 Tool 一个具名 Function、一个中文指导型 Skill”；只有硬安全或副作用子图才增加由运行时证明的 `workflow.json`。禁止退回“一个页面一个大 Tool”。
- 最终 MCP Tool 的输入、输出、请求行为、副作用、错误或 Skill 使用方式发生变化时，必须同步更新私有 `validation/private/EXPECTED.zh-CN.md`；机器门禁通过不能替代该文件要求的人工可读结论。
- 每条私有 Case 必须同时维护中文 `PAGE.md`、`MCP.zh-CN.md` 和 `SKILL.md`；页面语义或工具契约变化时三者与 Function 向量必须在同一回合同步，禁止退化为只有源码或英文摘要。

## 开发门禁

宣布完成前至少运行：

```bash
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
pnpm validate:fixtures
```

真实 Codex 评分是独立 smoke 门禁：`pnpm validate:codex-smoke`。
