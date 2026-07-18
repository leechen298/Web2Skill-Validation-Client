# 表单控件与数据来源覆盖矩阵（私有）

本文件用于维护者审计，不得复制到 Web2Skill 工作区、Codex 评分输入或公共报告。页面不会显示 `local/bootstrap/onDemand` 等答案提示。

## 常用控件范围

项目实际使用 Ant Design Vue 的 `Form` 作为表单容器，并覆盖 18 个常用输入家族。`Textarea` 是 `Input` 的常用长文本变体，因此单独列入可操作覆盖；`Form` 本身不产生业务值，不计入输入家族数量。

| 输入家族 | 本地 JS 固定配置（`/form`） | 初始化 API 配置 | 用户触发 API 配置 |
| --- | --- | --- | --- |
| AutoComplete | 建议供应商 | 组织优选伙伴 | 政策适用供应商 |
| Cascader | 采购分类 | 组织经营区域 | 政策适用区域 |
| Checkbox | 合规要求 | 组织资质 | 政策强制资质 |
| ColorPicker | 项目标识色 | 组织标识色 | 政策风险色 |
| DatePicker | 期望交付日期 | 协议有效期 | 政策生效日 |
| Input | 采购项目名称 | 组织参考编号 | 政策参考编号 |
| InputNumber | 预计采购金额 | 年供应能力 | 政策支出上限 |
| Mentions | 协同团队 | 关系负责人 | 政策审批参与人 |
| Radio | 采购方式 | 组织合作模式 | 政策寻源路径 |
| Rate | 项目重要程度 | 最低质量评分 | 风险容忍评分 |
| Select | 成本中心 | 主营品类 | 政策采购品类 |
| Slider | 预算执行区间 | 交付周期窗口 | 政策允许交期 |
| Switch | 加急交付 | 组织加急能力 | 政策加急批准 |
| TimePicker | 每日收货截止时间 | 服务开始时间 | 政策交付截止时间 |
| Transfer | 采购评审成员 | 服务组合 | 政策要求服务 |
| TreeSelect | 需求部门 | 负责组织 | 政策审批组织 |
| Upload | 采购需求附件 | 组织资质文件 | 政策支持文件 |
| Textarea | 采购背景与准入说明 | 组织备注 | 政策特别条款 |

本地配置位于 `apps/web/src/base-application.ts`；初始化配置由 `/api/workbench/context` 返回；条件配置仅在用户选择采购场景和采购类型并点击匹配后由 `/api/procurement/policies` 返回。API/E2E 必须断言三组的 `family` 集合与共享 `controlFamilies` 精确一致。

表单页的条件元数据只定义字段、约束和合法选项，不是申请正文值。用户仍须在“专项采购要求”中填写或选择最终值。政策就绪后若采购场景或采购类型改变，页面必须立即清空旧政策控件值、检查回执和提交回执，并禁用专项页签、检查和提交，直至用户重新匹配当前组合。

## 表格页选项联动

| 控件 | 来源 | 可验证行为 |
| --- | --- | --- |
| 采购场景 | 前端本地 JS 常量 | 选择时不发选项请求 |
| 采购类型 | 条件 HTTP 接口 | 未选场景时禁用；选择场景后请求 `/api/procurement/options/purchase-types?scenario=...`，使用响应选项并保存 `optionSetId`；场景变化后清除旧类型与旧政策 |
| 服务省份 | 前端本地 JS 常量 | 选择时触发城市请求 |
| 服务城市 | 条件 HTTP 接口 | 初始禁用；请求 `/api/service-locations/cities?province=...` 完成后启用，并保存城市 `optionSetId` |
| 组织合作档案 18 类控件 | 初始化 HTTP 接口 | 页面加载调用一次 `/api/workbench/context?view=table` |
| 专项采购政策 18 类控件 | 条件 HTTP 接口 | 用户点击匹配前不得请求；请求携带采购类型 `optionSetId`，响应 `requestId` 随最终查询提交 |

采购场景、采购类型、服务省份和服务城市都必须进入 `/api/suppliers`，采购类型/城市/政策的来源标识也必须一并进入并由后端校验，且组合必须确定性改变结果。具体为采购类型 `optionSetId -> purchaseTypeOptionSetId`、政策 `requestId -> policyRequestId`、城市 `optionSetId -> serviceCityOptionSetId`；三者都要进入查询和排序请求。任何可操作但被后端忽略的筛选参数、失效来源标识或写死标识都视为回归失败。

## 表单页逐级接口联动

| 父级动作 | 中间接口 | 生成的下一级或凭据 | 下游绑定 |
| --- | --- | --- | --- |
| 选择采购场景 A | `/api/procurement/options/purchase-types` | 采购类型 B + `purchaseTypeOptionSetId` | 部门接口、政策接口、校验/创建正文 |
| 选择采购类型 B | `/api/procurement/options/departments` | 申请部门 C + `departmentOptionSetId` | 政策接口、校验/创建正文 |
| 选择申请部门 C 并匹配政策 | `/api/procurement/policies?view=form...` | 专项政策元数据 + `policyRequestId` | 校验/创建正文的 `selectionContext` |
| 检查申请 | `/api/procurement-requests/validate` | `checkId` | 创建请求的 `X-Validation-Check-Id` |

父级变化必须立即清空全部下游选项、政策、校验回执和提交能力。E2E 必须同时断言选项内容、请求顺序、查询参数、正文三项来源标识和创建 Header，不能只断言下拉框看起来发生变化。
