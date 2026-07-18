# Web2Skill Validation Client

状态：`capability-model-redesign / reference-self-check-passed / candidate-not-evaluated（2026-07-17）`

本项目提供一个与 Web2Skill 隔离的全栈黑盒验证环境。它同时承担四个角色：

1. 提供一个可由人类或 Codex `@电脑` 操作的企业采购与供应商管理系统；
2. 提供稳定、可观察的本地配置、初始化接口数据源、条件/联动接口数据源；
3. 私有保存 Function Core、MCP Tool、Skill 和能力契约的基准答案；
4. 在本地完成确定性比对，将完全脱敏的度量交给 Codex 评分，只向 Web2Skill 返回白名单报告。

Web2Skill 不得读取本仓库代码。它可以像面对真实第三方网站一样观察页面上公开的业务界面与 HTTP 行为，但公开页面和接口只使用合成业务数据，不承载任何真实客户、供应商、订单、人员、联系方式、凭证或内部经营规则。Web2Skill 不能获知该站点的验证身份、隐藏业务真相、基准答案、评分规则或内部目录，最终只能消费脱敏报告。

提供给 Web2Skill 的唯一默认启动入口是：

```bash
pnpm serve
```

该命令先构建项目，再由单一 Express 进程在 `127.0.0.1:4391` 只发布 `dist/web` 与公开 `/api`。`pnpm dev` 启动的 Vite 只供本仓库开发调试，**不得作为 Web2Skill 录制入口**。

## 产品范围

前端使用 Vue 3、TypeScript、Vite 和 Ant Design Vue；后端使用 Node.js、TypeScript 和 Express。页面只有两个主入口：

- `/table`：供应商目录检索，包含准入状态、服务区域、资质、履约评分等业务筛选，以及分页、排序、行展开和详情联动；
- `/form`：采购申请与供应商准入表单，覆盖 Ant Design 数据录入类的 18 个常见控件家族，并包含预算、品类、交付、审批和附件等业务规则。

控件家族为：

```text
AutoComplete, Cascader, Checkbox, ColorPicker, DatePicker, Input,
InputNumber, Mentions, Radio, Rate, Select, Slider, Switch, TimePicker,
Transfer, TreeSelect, Upload, Textarea
```

每个家族都必须出现三次：

- `local`：选项或约束来自前端代码常量；
- `initial`：页面初始化时由接口返回；
- `conditional`：只有满足条件或发生联动后才请求接口。

对没有“选项”的控件，数据源指 placeholder、默认值、范围、步长、格式、marks、preset、上传策略等可配置元数据。

三类来源的逐控件业务字段映射，以及表格页本地独立选项、初始化选项和异步联动选项的证据，见 `control-source-coverage.zh-CN.md`。该文件属于 Validation Client 私有说明，不得交给 Web2Skill。

参考组件范围：[Ant Design 组件总览](https://ant.design/components/overview-cn/)。

## 验证链路

```text
私有用例编排器和隐藏业务真相
  -> Codex @电脑按指南操作页面
  -> Web2Skill录制并生成导出包
  -> Validation Client接收候选导出包
  -> 本地结构/语义/安全比对 + Function私有向量 + MCP stdio dry-run
  -> 只生成布尔、数值、枚举度量与闭集匿名 findings
  -> Codex严格Schema评分
  -> 白名单脱敏报告（不含业务信息）
  -> Web2Skill只消费报告
```

## 文档入口

1. `architecture.zh-CN.md`：组件、信任边界和数据流；
2. `validation-protocol.zh-CN.md`：用例、基准答案、脱敏和评分契约；
3. `codex-computer-use-guide.zh-CN.md`：Codex `@电脑` 完整操作流程；
4. `threat-model.zh-CN.md`：防泄漏和隔离要求。
5. `control-source-coverage.zh-CN.md`：18 个常用输入家族与三类来源的私有覆盖矩阵。
6. `mcp-skill-capability-model.zh-CN.md`：Page Context、Function、MCP Tool、指导型 Skill、约束型 Workflow 的当前能力模型与两页 Tool 清单。
7. `web2skill-validation-handoff.zh-CN.md`：本轮能力模型重构的公开交接状态、候选导出契约与验证入口。
8. `../validation/private/README.zh-CN.md`：私有人工验收索引，直接定位逐 Case 的完整 PAGE/MCP/SKILL/Workflow 说明；仅 Validation Client 验证人员可读。

## 完成定义

- 两个页面可真实运行且键盘/可访问性标签可操作；
- Web2Skill 使用 `pnpm serve` 的单一 Express 入口；对 `/@fs`、`/validation`、`/packages`、`/apps`、`/src`、`/tests`、`/.git` 等仓库探测路径均返回闭集 404，而不是源码或 SPA fallback；
- 页面表现为完整业务系统而不是控件展览；
- 表单页 18 个控件家族 × 3 类数据源有机器可读覆盖证明；表格页具备初始化/条件控件矩阵、场景→采购类型和省份→城市异步联动；表单页具备场景→采购类型→部门→政策→校验→创建的接口因果链；
- 初始化数据不会被误算为条件数据，条件数据在触发前不会请求；
- 私有基准包含多能力 bundle、逐 Tool 具名 Function、一个 Server 的 MCP `tools[]`、逐 Case 中文 `PAGE.md`、中文 `MCP.zh-CN.md`、中文指导型 `SKILL.md` 和必要的约束型 `workflow.json`；
- 候选每个 Function 必须通过隔离成功/失败向量，候选 MCP 必须通过隔离 stdio 精确 tools/list、标准 Tool 自描述元数据、逐 Tool direct-arguments dry-run 和非法参数 `isError=true`；
- 候选包经过大小、文件数、符号链接、路径穿越、敏感值和 Schema 门禁；
- Codex 只接收脱敏度量，输出只能落在严格枚举 Schema；
- 公共 JSON/中文报告包含逐指标与匿名 finding，可单独核对 PAGE、MCP 人工手册和 SKILL；两份报告都通过泄漏扫描，不含私有权重、源码、业务说明、路径、字段和值；
- 单测、接口测试、构建和浏览器 E2E 全部通过。

2026-07-16 的 C001、C002 `PASS / 100` 仅针对现已废止的“每个页面一个编排型 MCP Tool”基线。该结果只能证明旧 evaluator 与旧 Golden 候选闭环，不能证明当前“独立可组合 MCP Tools + 指导型 Skill / 约束型 Workflow”目标已经实现。自 2026-07-17 起，该结果仅保留为历史记录，不计入当前通过状态。

多能力清单、逐 Tool Function/MCP 基准、中文 Skill/Workflow 基准及多 Tool evaluator 已完成重建和自校验，当前参考端状态为 `REFERENCE_SELF_CHECK_PASSED`。这只证明 Validation Client 的新基准、fixture 和门禁闭环可运行；真实 Web2Skill 新导出包仍是 `NOT_EVALUATED`，不是 `PASS` 或 `FAIL`。在真实候选完成全链重跑之前，不得重新声明业务 Case `PASS` 或 `100`。
