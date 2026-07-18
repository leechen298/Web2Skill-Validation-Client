# Web2Skill Validation Client

状态：`implemented-and-verified / 已实现并验证（2026-07-16）`

本项目提供一个与 Web2Skill 隔离的全栈黑盒验证环境。它同时承担四个角色：

1. 提供一个可由人类或 Codex `@电脑` 操作的企业采购与供应商管理系统；
2. 提供稳定、可观察的本地配置、初始化接口数据源、条件/联动接口数据源；
3. 私有保存 Function Core、MCP Tool、Skill 和能力契约的基准答案；
4. 在本地完成确定性比对，将完全脱敏的度量交给 Codex 评分，只向 Web2Skill 返回白名单报告。

Web2Skill 不得读取本仓库代码。它可以像面对真实第三方网站一样观察页面上公开的业务界面与 HTTP 行为，但公开页面和接口只使用合成业务数据，不承载任何真实客户、供应商、订单、人员、联系方式、凭证或内部经营规则。Web2Skill 不能获知该站点的验证身份、隐藏业务真相、基准答案、评分规则或内部目录，最终只能消费脱敏报告。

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

三类来源的逐控件业务字段映射，以及表格页固定选项、初始化选项和异步联动选项的证据，见 `control-source-coverage.zh-CN.md`。该文件属于 Validation Client 私有说明，不得交给 Web2Skill。

参考组件范围：[Ant Design 组件总览](https://ant.design/components/overview-cn/)。

## 验证链路

```text
私有用例编排器和隐藏业务真相
  -> Codex @电脑按指南操作页面
  -> Web2Skill录制并生成导出包
  -> Validation Client接收候选导出包
  -> 本地结构/语义/安全比对
  -> 只生成布尔、数值、枚举度量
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

## 完成定义

- 两个页面可真实运行且键盘/可访问性标签可操作；
- 页面表现为完整业务系统而不是控件展览；
- 表单页 18 个控件家族 × 3 类数据源有机器可读覆盖证明；表格页同时具备初始化/条件控件矩阵、本地 Select 联动和异步省份/城市联动；
- 初始化数据不会被误算为条件数据，条件数据在触发前不会请求；
- 私有基准包含 Function Core、MCP、Skill 和 Web2Skill V0 结构答案；
- 候选包经过大小、文件数、符号链接、路径穿越、敏感值和 Schema 门禁；
- Codex 只接收脱敏度量，输出只能落在严格枚举 Schema；
- 公共报告通过泄漏扫描，且不含源码、业务说明、路径、字段和值；
- 单测、接口测试、构建和浏览器 E2E 全部通过。

2026-07-16 已实际通过：`pnpm typecheck`、21 项单元/接口测试、12 项私有评估器 fixture 测试、生产构建、3 项 Chromium E2E，以及真实 Codex 严格 Schema 评分 smoke。表格 E2E 明确断言固定选项联动不发请求、省份触发城市异步请求、跨父级清空旧值，以及组合筛选把 48 家确定性缩小为 2 家。
