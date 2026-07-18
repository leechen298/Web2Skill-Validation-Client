# 架构与信任边界

## 仓库角色

Validation Client 是外部观察者。它不能链接 Web2Skill 源码，也不把基准答案暴露为站点接口。双方只通过以下边界相遇：

1. Codex 或人类在 Web2Skill 管理的 Chromium 中访问一个具有真实业务属性的采购与供应商管理站点；
2. 外部编排器把 Web2Skill 已导出的候选目录交给本项目 CLI；
3. 本项目把公共脱敏报告交还给 Web2Skill。

## 组件

```text
apps/web
  Vue 页面、三类控件元数据、可访问性标签、确定性操作入口

apps/server
  页面业务 API、初始化与条件数据源、上传、表格查询、表单保存
  pnpm serve 的单一安全入口；只发布 dist/web 与公开 API

packages/contracts
  页面 API Schema、用例覆盖 Schema、公共报告白名单 Schema

packages/evaluator
  候选包安全读取、本地比对、脱敏度量、Codex adapter、报告扫描

validation/private
  私有用例目录与基准答案；不得由 HTTP 静态服务暴露

reports
  只保存通过白名单 Schema 与泄漏扫描的公共报告
```

## 浏览器发布边界

Web2Skill 只能访问 `pnpm serve` 启动的 `http://127.0.0.1:4391`。该入口先构建前端，再由 Express 同源发布静态产物和业务 API，因此浏览器不需要接触 Vite 模块转换或仓库文件系统。

`pnpm dev` 的 Vite 服务器只允许本仓库维护者开发调试。它不具备黑盒验证所需的源码隔离保证，禁止交给 Web2Skill。

安全入口对公开 API 之外的仓库探测路径显式返回闭集 404，包括 `/@fs`、`/validation`、`/packages`、`/apps`、`/src`、`/tests` 和 `/.git`。这些路径不得落入 SPA fallback；只有合法页面路由才可返回 `dist/web/index.html`。

## 当前 Web2Skill 对齐面

2026-07-17 起，基准答案按能力图产物链组织：

```text
浏览器证据
  -> PAGE.md（页面定位、目标、区域、依赖与边界）
  -> Capability Graph / capabilities.json
  -> Functions（每个独立能力一个可测试入口）
  -> 一个 MCP Server 的 tools[]
  -> 指导型 SKILL.md
  -> 可选的约束型 WORKFLOW.json
  -> preflight-report.json
  -> approval-audit.json
  -> live-verification.json
  -> export-manifest.json
```

Page Context 是 Agent 理解页面业务定位、用户目标、区域、动态依赖、副作用和边界的入口；MCP 是协议；MCP Server 是承载多个能力的服务端；MCP Tool 是 Agent 可独立发现和调用的稳定业务能力；Function 是 Tool 的实现；Skill 是推荐组合知识；Workflow 只表达必须由 Host、runtime、Function 或目标 API 强制执行的因果、安全和副作用约束。详细定义、Tool 划分标准以及 C001/C002 能力清单见 `mcp-skill-capability-model.zh-CN.md`。

Validation Client 不要求候选源码与基准源码逐字一致。它在本地先抽取可验证的不变量：页面介绍结构与能力覆盖、能力集合、逐 Tool 输入输出、来源分类、请求与 binding、HTTP 方法、副作用、成功条件、Page/Function/MCP/Skill/Workflow 一致性、凭证隔离、证据引用、preflight 和 live verification 状态，再把这些不变量压缩为匿名度量与闭集 findings。finding 只描述失败产物、检查类别、原因和可选的有序位置/行为类别，不包含 Tool 名、业务字段和值。

一个内部 JavaScript 函数或一个 HTTP 请求不自动等于一个 Tool。是否暴露取决于它是否具有独立业务语义、稳定契约、单独调用和复用价值。固定本地选项在本轮 Golden 中因具备独立发现价值而建模为 Tool；纯传输 helper、解析函数和 UI 状态机不暴露。Agent 可以自由组合 Tool，Skill 不得把它们重新封装成一个页面级大调用。

## 信任域

| 域 | 可见内容 | 不得看见 |
| --- | --- | --- |
| 测试站点 | 对真实用户公开的采购/供应商页面与公开 API | 隐藏业务真相、基准答案、评分规则、报告内部明细 |
| Web2Skill | 浏览器中可观察的公开业务表面、自己的候选包、公共报告 | 站点验证身份、Validation Client 源码、隐藏业务规则和私有用例 |
| 本地确定性评估器 | 候选包和基准答案 | 无限制外发权限 |
| Codex 评分进程 | 匿名度量、闭集 findings 与枚举规则 | 文件、源码、文案、URL、业务字段、HTTP 正文 |
| 公共报告目录 | 数值、布尔、枚举和闭集 findings | 自由文本、优化建议和任何原始证据 |

## 失败策略

- 候选包不可读、超限、含符号链接或路径逃逸：`REJECTED_INPUT`；
- 基准答案缺失或自身校验失败：`INVALID_BASELINE`；
- 脱敏度量 Schema 不通过：不得启动 Codex；
- Codex 未认证、超时或输出不符合 Schema：`EVALUATOR_UNAVAILABLE`；
- 公共报告泄漏扫描失败：不写报告，返回 `REPORT_BLOCKED`。

## 业务表面与业务真相

“业务信息不暴露”不等于把页面做成无语义控件清单。页面必须具备供应商准入、采购类型、预算、交付区域、资质、风险和审批等可由普通用户理解的业务属性，这是 Web2Skill 需要从浏览器证据中理解的公开表面。

这个公开表面只允许使用为验证目的生成的合成业务数据。真实企业名称、客户、供应商、订单、员工、联系方式、凭证、合同和内部经营数据不得进入前端资源、公开 API、录制证据或报告。

私有业务真相包括：为什么某个字段出现、来源究竟属于 local/initial/conditional、哪些请求是能力链的一部分、字段与 API 的精确 binding、成功条件、副作用、风险、权重和标准答案。这些内容只存在于 `validation/private`，不得由 HTTP 服务暴露，也不得写进 Codex prompt 或公共报告。
