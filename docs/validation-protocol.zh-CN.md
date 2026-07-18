# 黑盒验证协议

## 用例层级

第一批用例以“企业采购与供应商准入”为业务载体，覆盖四层：

1. `UI_MATRIX`：证明 18 个控件家族在本地规则、组织初始化配置与采购场景联动中均真实承担业务含义；
2. `TABLE_READ`：供应商组合搜索、本地 Select 联动、省份触发的异步城市选项、条件政策加载、GET 查询、分页、排序与详情联动；
3. `FORM_CREATE`：采购/准入完整表单、上传、条件元数据、校验失败和成功创建；
4. `EXPORT_QUALITY`：Capability Draft、Function Core、MCP Tool、Skill、preflight、approval、live verification 与导出清单。

每个用例有两个名字：私有语义名字与公共不可逆别名。Web2Skill、Codex 评分进程和公共报告只允许看到类似 `C001` 的别名；站点 UI 也不得出现“验证”“基准”“答案”等身份提示。

## 私有答案

每个可生成能力至少包含：

- `case.json`：输入、来源、请求链、副作用和成功规则；
- `operation.json`：与 Web2Skill V0 对齐的声明式操作基准；
- `function-core/index.mjs`：可独立执行的基准函数；
- `mcp-tool/config.json` 与 `mcp-tool/index.mjs`：stdio MCP 基准配置；
- `SKILL.md`：调用该 MCP Tool 的基准 Skill；
- `assertions.json`：只由本地评估器读取的语义和安全断言。

基准不是字符串快照。代码格式、变量名和描述措辞不同不应扣分，只比较可观察契约。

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
- 永不执行候选 Function Core 或 MCP，协议验证在隔离子进程中使用只读网络策略另行进行；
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
```

禁止包含：文件名、路径、URL、HTTP 正文、参数名、页面字段、业务描述、代码、diff、hash 原文、错误堆栈或自由文本。

## Codex 评分

Codex 只根据匿名度量给出严格 JSON：

- `verdict`: `PASS | PARTIAL | FAIL | BLOCKED`；
- 五个 0..100 分维度；
- 预定义 `issue_codes`；
- 预定义 `improvement_priorities`；
- 不允许自由文本字段。

评分器不得使用候选目录作为工作目录；使用临时空目录，关闭会话持久化，并只继承运行 Codex 所需的最小环境变量。Codex 输出通过 Schema 解析和枚举白名单后才能生成公共报告。

## 公共报告

公共报告只包含：版本、随机 run id、case alias、时间、总分、维度分、门禁结果、issue code、priority code、评估器状态。报告不得包含任何项目实现或业务信息。

Web2Skill 可根据 issue code 调整方向，例如：

- `EVIDENCE_COVERAGE_LOW`
- `SOURCE_PROVENANCE_INCOMPLETE`
- `REQUEST_CHAIN_MISMATCH`
- `MCP_SKILL_CONTRACT_MISMATCH`
- `SECRET_LEAK_RISK`
- `LIVE_VERIFICATION_MISSING`

这些代码描述的是通用能力缺口，不揭示验证站点的业务。
