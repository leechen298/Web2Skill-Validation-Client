import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  listProcurementScenarios,
  getBaseApplicationFields,
  getOrganizationProfileFields,
  listProcurementPurchaseTypes,
  listProcurementDepartments,
  getFormProcurementPolicyFields,
  uploadProcurementAttachment,
  validateProcurementRequest,
  createProcurementRequest,
} from "../function-core/index.mjs";

const scenario = z.enum(["routine", "urgent", "innovation"])
  .describe("采购场景：routine=常规采购，urgent=紧急采购，innovation=创新项目采购。应优先使用 list_procurement_scenarios 返回的 value。");
const purchaseType = z.enum(["goods", "services", "framework"])
  .describe("采购类型：goods=货物，services=服务，framework=框架。必须来自当前场景的 list_procurement_purchase_types 返回值。");

const metadataOptionSchema = z.object({
  label: z.string().min(1).max(80).describe("展示给用户的中文选项名称。"),
  value: z.string().min(1).max(80).describe("传给后续 Tool 或领域对象的稳定选项值。"),
  parentValue: z.string().min(1).max(80).optional().describe("级联或树形选项的父节点 value；顶级选项没有该字段。"),
  disabled: z.boolean().optional().describe("该选项是否禁止选择；缺省表示可选择。"),
}).strict();

const defaultValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.tuple([z.number(), z.number()]),
]);

const controlMetadataSchema = z.object({
  fieldKey: z.string().regex(/^[a-z][a-zA-Z0-9]*$/).describe("字段在所属 section 中的稳定键名。"),
  family: z.enum(["AutoComplete", "Cascader", "Checkbox", "ColorPicker", "DatePicker", "Input", "InputNumber", "Mentions", "Radio", "Rate", "Select", "Slider", "Switch", "TimePicker", "Transfer", "TreeSelect", "Upload", "Textarea"]).optional().describe("页面控件家族；真实服务响应包含该字段。"),
  label: z.string().min(1).max(80).optional().describe("字段中文名称；真实服务响应包含该字段。"),
  required: z.boolean().optional().describe("用户提交时是否必填；真实服务响应包含该字段。"),
  placeholder: z.string().max(120).optional().describe("填写提示。"),
  options: z.array(metadataOptionSchema).max(100).optional().describe("该字段允许选择的选项。"),
  min: z.number().optional().describe("数字或评分下限。"),
  max: z.number().optional().describe("数字、评分或文本长度上限。"),
  step: z.number().positive().optional().describe("数值步长。"),
  format: z.string().max(40).optional().describe("日期或时间格式。"),
  marks: z.array(z.object({ value: z.number(), label: z.string().max(30) }).strict()).max(20).optional().describe("滑块刻度。"),
  presets: z.array(z.object({ label: z.string().max(40), value: z.string().max(40) }).strict()).max(20).optional().describe("预设值。"),
  accept: z.array(z.string().max(80)).max(20).optional().describe("允许上传的媒体类型。"),
  maxFiles: z.number().int().positive().max(10).optional().describe("最多附件数。"),
  maxBytes: z.number().int().positive().max(10_000_000).optional().describe("单文件最大字节数。"),
  prefixes: z.array(z.string().min(1).max(3)).max(5).optional().describe("Mentions 等控件允许的触发前缀。"),
  defaultValue: defaultValueSchema.optional().describe("页面建议的默认值。"),
}).strict();

const shortText = (description) => z.string().trim().min(1).max(120).describe(description);
const choice = (description) => z.string().min(1).max(80).describe(description);
const path = (description) => z.array(z.string().min(1).max(80)).min(2).max(5).describe(description);
const choices = (description) => z.array(z.string().min(1).max(80)).min(1).max(20).describe(description);
const color = (description) => z.string().regex(/^#[0-9A-Fa-f]{6}$/).describe(description);
const date = (description) => z.string().date().describe(description);
const amount = (description) => z.number().nonnegative().max(100_000_000).describe(description);
const mention = (description) => z.string().trim().min(2).max(240).describe(description);
const rating = (description) => z.number().min(0).max(5).describe(description);
const range = (description) => z.tuple([z.number().nonnegative(), z.number().nonnegative()]).refine(([from, to]) => from <= to).describe(description);
const time = (description) => z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).describe(description);
const attachmentTokens = (description, max = 5) => z.array(z.string().regex(/^upl_[a-f0-9]{16}$/)).max(max).describe(description);
const longText = (description) => z.string().trim().min(1).max(1000).describe(description);

const baseApplicationSchema = z.object({
  suggestedSupplier: shortText("建议供应商名称或简称。"),
  categoryPath: path("采购分类级联路径，至少包含父、子两级 value。"),
  complianceRequirements: choices("合规要求 value 列表。"),
  priorityColor: color("项目标识色，格式为 #RRGGBB。"),
  neededDate: date("期望交付日期，格式 YYYY-MM-DD。"),
  requestTitle: shortText("采购项目名称；必须与顶层 requestTitle 完全一致。"),
  estimatedAmount: amount("预计采购金额；必须与顶层 estimatedAmount 完全一致。"),
  stakeholderMentions: mention("协同团队提及文本，例如 @采购运营组。"),
  procurementMode: choice("采购方式 value，例如 inquiry、negotiation 或 single-source。"),
  importanceRating: rating("项目重要程度，0 至 5。"),
  costCenter: choice("成本中心 value。"),
  budgetRange: range("预算执行区间 [起始百分比, 结束百分比]。"),
  urgentDelivery: z.boolean().describe("是否要求加急交付。"),
  deliveryTime: time("每日收货截止时间，HH:mm。"),
  evaluationMembers: choices("采购评审成员 value 列表。"),
  ownerDepartment: choice("需求部门 value。"),
  attachments: attachmentTokens("采购需求附件 token；最多 3 个。token 应来自已确认的 upload_procurement_attachment。", 3),
  justification: longText("采购背景、交付范围、准入原因和验收要求。"),
}).strict().describe("采购申请区的 18 个字段值；不能把字段元数据原样填入此对象。");

const organizationProfileSchema = z.object({
  preferredPartner: shortText("组织档案建议合作方。"),
  operatingRegion: path("经营区域级联路径。"),
  requiredCertifications: choices("组织档案要求的认证 value 列表。"),
  identityColor: color("组织标识色，格式为 #RRGGBB。"),
  agreementExpiry: date("合作协议到期日，YYYY-MM-DD。"),
  organizationReference: shortText("组织档案引用编号。"),
  annualCapacity: amount("组织年度供应能力。"),
  relationshipManagers: mention("关系经理提及文本。"),
  cooperationModel: choice("合作模式 value。"),
  minimumQualityRating: rating("最低质量评分，0 至 5。"),
  primaryCategory: choice("组织主营类别 value。"),
  leadTimeWindow: range("组织交付周期范围 [最少天数, 最多天数]。"),
  supportsRush: z.boolean().describe("组织是否支持加急。"),
  serviceStartTime: time("每日服务开始时间，HH:mm。"),
  servicePortfolio: choices("组织服务范围 value 列表。"),
  responsibleUnit: choice("组织责任单元 value。"),
  qualificationFiles: attachmentTokens("组织资质附件 token；应来自已确认的上传。"),
  organizationNotes: longText("组织合作档案补充说明。"),
}).strict().describe("组织合作档案区的 18 个字段值；键由 get_organization_profile_fields 描述。");

const scenarioRequirementsSchema = z.object({
  policySupplier: shortText("政策建议供应商。"),
  eligibleRegion: path("政策允许区域级联路径。"),
  mandatoryCredentials: choices("政策强制资质 value 列表。"),
  riskColor: color("风险标识色，格式为 #RRGGBB。"),
  policyEffectiveDate: date("政策生效日期，YYYY-MM-DD。"),
  policyReference: shortText("政策引用编号。"),
  spendLimit: amount("政策采购金额上限。"),
  approvalParticipants: mention("审批参与人提及文本。"),
  sourcingRoute: choice("寻源路径 value。"),
  riskToleranceRating: rating("风险容忍评分，0 至 5。"),
  policyCategory: choice("政策采购分类 value。"),
  permittedLeadTime: range("政策允许交付周期 [最少天数, 最多天数]。"),
  expediteApproved: z.boolean().describe("政策是否允许加急。"),
  deliveryCutoff: time("政策收货截止时间，HH:mm。"),
  requiredServices: choices("政策要求服务 value 列表。"),
  approverUnit: choice("政策审批单位 value。"),
  supportingDocuments: attachmentTokens("政策支持材料 token；应来自已确认的上传。"),
  specialTerms: longText("专项政策条款。"),
}).strict().describe("当前场景、采购类型、部门对应的 18 个专项要求字段值。");

const procurementRequest = z.object({
  scenario,
  purchaseType,
  requestTitle: z.string().trim().min(4).max(120).describe("采购项目名称，4 至 120 字符。"),
  requesterName: z.string().trim().min(2).max(40).describe("申请人姓名，2 至 40 字符。"),
  departmentCode: z.string().regex(/^DPT-\d{3}$/).describe("申请部门编码，来自 list_procurement_departments 的 option value。"),
  estimatedAmount: z.number().positive().max(100_000_000).describe("预计采购金额，大于 0 且不超过 100000000。"),
  selectionContext: z.object({
    purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).describe("list_procurement_purchase_types 为当前 scenario 返回的 optionSetId。"),
    departmentOptionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/).describe("list_procurement_departments 为当前 scenario/purchaseType 返回的 optionSetId。"),
    policyRequestId: z.string().regex(/^pol_form_(routine|urgent|innovation)_(goods|services|framework)_DPT-\d{3}_202607$/).describe("get_form_procurement_policy_fields 为当前选择组合返回的 requestId。"),
  }).strict().describe("证明三个异步选项/政策响应同源且未过期的来源标识。"),
  sections: z.object({
    baseApplication: baseApplicationSchema,
    organizationProfile: organizationProfileSchema,
    scenarioRequirements: scenarioRequirementsSchema,
  }).strict().describe("页面三个业务区的完整字段值，每个区均须提供 18 个字段。"),
}).strict().describe("完整 ProcurementRequest。创建时必须与取得 validationCheckId 的校验正文 canonical-equal。");

const dryRunDataSchema = z.object({
  dryRun: z.literal(true).describe("固定为 true，表示本次没有访问目标接口或执行副作用。"),
  validatedInput: z.record(z.string(), z.unknown()).describe("已经通过该 Tool inputSchema 校验的原始入参。"),
  operationPolicy: z.object({
    authentication: z.literal("none").describe("目标接口不要求认证。"),
    sideEffect: z.enum(["read", "create"]).describe("能力的副作用分类。"),
    readOnly: z.boolean().describe("是否为只读能力。"),
    automaticRetry: z.literal(false).describe("本测试扩展不自动重试任何 Tool。"),
  }).strict(),
  operationSummary: z.object({
    stepCount: z.number().int().min(0).max(1).describe("真实调用预计执行的 HTTP 请求数；本地能力为 0，其余为 1。"),
    methods: z.array(z.enum(["GET", "POST"])).max(1).describe("真实调用使用的 HTTP 方法。"),
    targetOrigins: z.array(z.string().url()).max(1).describe("真实调用的目标 origin。"),
    attachmentCount: z.number().int().min(0).max(1).describe("本次输入包含的待上传附件数。"),
  }).strict(),
}).strict().describe("WEB2SKILL_DRY_RUN=1 时返回的本项目测试扩展；它不是 MCP 标准字段。");

const resultSchema = (liveDataSchema, liveStatus = 200) => z.object({
  status: liveStatus === 200
    ? z.literal(200).describe("Function/目标接口成功状态码；dry-run 固定为 200。")
    : z.union([z.literal(200), z.literal(liveStatus)]).describe(`dry-run 为 200；真实成功调用为 ${liveStatus}。`),
  data: z.union([liveDataSchema, dryRunDataSchema]).describe("真实业务结果，或启用 WEB2SKILL_DRY_RUN=1 时的执行计划。"),
}).strict();

const scenarioOptionsDataSchema = z.object({
  options: z.array(z.object({
    label: z.string().describe("采购场景中文名称。"),
    value: scenario,
  }).strict()).min(1).describe("可用采购场景列表。"),
}).strict();
const baseFieldsDataSchema = z.object({
  fields: z.array(controlMetadataSchema).length(18).describe("采购申请区 18 类控件的字段元数据。"),
}).strict();
const profileFieldsDataSchema = z.object({
  requestId: z.string().regex(/^ctx_form_202607$/).describe("本次表单上下文来源 ID。"),
  view: z.literal("form").describe("固定为 form。"),
  profile: z.array(controlMetadataSchema).length(18).describe("组织合作档案区 18 类控件的字段元数据。"),
}).strict();
const purchaseTypesDataSchema = z.object({
  requestId: z.string().regex(/^opt_purchase_types_(routine|urgent|innovation)_202607$/).optional().describe("目标服务正常响应中的请求 ID。"),
  optionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).describe("当前场景采购类型选项集来源 ID；必须传给后续 Tool。"),
  scenario,
  options: z.array(metadataOptionSchema).min(1).max(10).describe("当前场景允许的采购类型。"),
}).strict();
const departmentsDataSchema = z.object({
  requestId: z.string().regex(/^opt_departments_(routine|urgent|innovation)_(goods|services|framework)_202607$/).optional().describe("目标服务正常响应中的请求 ID。"),
  optionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/).describe("当前场景和采购类型对应的部门选项集来源 ID。"),
  scenario,
  purchaseType,
  options: z.array(metadataOptionSchema).min(1).max(20).describe("允许提交采购申请的部门。"),
}).strict();
const policyFieldsDataSchema = z.object({
  requestId: z.string().regex(/^pol_form_(routine|urgent|innovation)_(goods|services|framework)_DPT-\d{3}_202607$/).describe("当前选择组合的政策来源 ID；须写入 request.selectionContext.policyRequestId。"),
  view: z.literal("form").describe("固定为 form。"),
  scenario,
  purchaseType,
  policies: z.array(controlMetadataSchema).length(18).describe("当前选择组合对应的 18 类专项要求字段元数据。"),
}).strict();
const uploadDataSchema = z.object({
  token: z.string().regex(/^upl_[a-f0-9]{16}$/).describe("可放入申请附件数组的上传 token。"),
  fileName: z.string().min(1).max(120).describe("服务确认的文件名，应与输入一致。"),
  mediaType: z.enum(["text/plain", "application/pdf", "image/png"]).describe("服务确认的媒体类型，应与输入一致。"),
  size: z.number().int().positive().max(262_144).describe("服务接收的解码后字节数。"),
  status: z.literal("READY").describe("固定 READY，表示 token 可用于申请正文。"),
}).strict();
const validationDataSchema = z.object({
  valid: z.literal(true).describe("固定为 true；业务拒绝不会作为成功结果返回。"),
  checkId: z.string().regex(/^chk_[a-f0-9]{16}$/).describe("绑定本次 request 正文的校验凭证；传给 create_procurement_request.validationCheckId。"),
  result: z.literal("ACCEPTABLE").describe("固定为 ACCEPTABLE。"),
}).strict();
const createDataSchema = z.object({
  receiptId: z.string().regex(/^PR-[A-F0-9]{12}$/).describe("新建采购申请的唯一回执号。"),
  status: z.literal("CREATED").describe("固定 CREATED，表示创建成功。"),
  createdAt: z.string().datetime().describe("ISO 8601 创建时间。"),
}).strict();

const runtimeContext = () => ({
  fetch: (url, init) => {
    const target = new URL(url);
    if (target.origin !== "http://validation.invalid") throw new Error("target rejected");
    target.protocol = "http:";
    target.hostname = "127.0.0.1";
    target.port = "4391";
    return fetch(target, init);
  },
});
const response = (result) => ({
  content: [{ type: "text", text: JSON.stringify(result) }],
  structuredContent: result,
});
const dry = (capabilityId, input, kind, sideEffect) => {
  const isHttp = kind === "http";
  const isPost = ["f07", "f08", "f09"].includes(capabilityId);
  return response({
    status: 200,
    data: {
      dryRun: true,
      validatedInput: input,
      operationPolicy: {
        authentication: "none",
        sideEffect,
        readOnly: sideEffect === "read",
        automaticRetry: false,
      },
      operationSummary: {
        stepCount: isHttp ? 1 : 0,
        methods: isHttp ? [isPost ? "POST" : "GET"] : [],
        targetOrigins: isHttp ? ["http://127.0.0.1:4391"] : [],
        attachmentCount: capabilityId === "f07" ? 1 : 0,
      },
    },
  });
};

export function createServer() {
  const server = new McpServer(
    { name: "enterprise-procurement-request-create", version: "2.1.0" },
    {
      instructions: "按用户目标选择最小的只读 Tool 集，不要为了查询字段或政策而创建记录。采购类型、部门、政策和校验返回的来源 token 必须原样传给下游。只有用户明确要求上传或创建时才进入受约束写入子图；上传/创建前由 Host 确认目标与内容，create_procurement_request 必须使用同一正文的 checkId 且不得自动重试。本说明不替代单 Tool description、SKILL.md 或 workflow.json。",
    },
  );

  server.registerTool("list_procurement_scenarios", {
    title: "采购申请：查询可选采购场景",
    description: "面向企业采购申请创建业务，查询申请表单允许选择的采购场景。用户尚未明确场景、使用中文场景名称、需要查看全部场景，或 Agent 需要把自然语言转换为稳定场景代码时调用；无入参。输出 options 中包含场景中文名称 label 和稳定代码 value，选中的 value 应作为 scenario 传给采购类型、部门、专项政策、申请校验和申请创建 Tool。该能力读取 MCP Server 内置业务选项，执行 0 次 HTTP 请求，只读、幂等且不产生外部副作用。",
    inputSchema: z.object({}).strict(),
    outputSchema: resultSchema(scenarioOptionsDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f01", input, "local", "read");
    return response(await listProcurementScenarios(input));
  });

  server.registerTool("get_base_application_fields", {
    title: "采购申请：读取基础申请区字段定义",
    description: "面向企业采购申请创建业务，读取基础申请区 sections.baseApplication 的 18 个字段定义。Agent 在询问用户需要填写哪些采购需求信息、解释字段约束或构造完整 ProcurementRequest 前调用；无入参。输出 fields 包含 fieldKey、控件类型、中文标签、必填规则、选项、格式和范围等元数据，应用这些元数据收集实际业务值后写入 request.sections.baseApplication，不能把 fields 元数据对象直接当作申请正文。该能力读取 MCP Server 内置字段定义，执行 0 次 HTTP 请求，只读、幂等且不产生外部副作用。",
    inputSchema: z.object({}).strict(),
    outputSchema: resultSchema(baseFieldsDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f02", input, "local", "read");
    return response(await getBaseApplicationFields(input));
  });

  server.registerTool("get_organization_profile_fields", {
    title: "采购申请：读取组织合作档案字段定义",
    description: "面向企业采购申请创建业务，从表单工作台上下文读取组织合作档案区 sections.organizationProfile 的 18 个字段定义。Agent 在询问合作方、资质、服务能力等组织档案信息，或构造完整 ProcurementRequest 前调用；无入参。输出 requestId、固定 view=form 和 profile 字段元数据，应用 profile 收集实际业务值后写入 request.sections.organizationProfile，不能把 profile 元数据直接提交。真实调用执行一次 GET /api/workbench/context?view=form，只读、幂等且不产生写入副作用。",
    inputSchema: z.object({}).strict(),
    outputSchema: resultSchema(profileFieldsDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f03", input, "http", "read");
    return response(await getOrganizationProfileFields(input, runtimeContext()));
  });

  server.registerTool("list_procurement_purchase_types", {
    title: "采购申请：按场景查询可选采购类型",
    description: "面向企业采购申请创建业务，在已知 scenario 后查询该场景允许选择的采购类型。用户需要选择货物、服务或框架采购类型，或场景发生变化导致旧类型失效时调用；关键入参 scenario 应来自 list_procurement_scenarios 的 value。输出 options、场景回显和与当前场景绑定的 optionSetId；选中的 options[].value 作为 purchaseType，optionSetId 必须原样传给部门查询、专项政策查询及最终 request.selectionContext.purchaseTypeOptionSetId。真实调用执行一次 GET /api/procurement/options/purchase-types，只读、幂等且不产生写入副作用；切换场景后必须重新查询。",
    inputSchema: z.object({
      scenario,
    }).strict(),
    outputSchema: resultSchema(purchaseTypesDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f04", input, "http", "read");
    return response(await listProcurementPurchaseTypes(input, runtimeContext()));
  });

  server.registerTool("list_procurement_departments", {
    title: "采购申请：按场景和类型查询可申请部门",
    description: "面向企业采购申请创建业务，在场景和采购类型已确定后查询允许发起申请的部门，并验证采购类型选项来源。用户需要选择申请部门，或 scenario、purchaseType 任一变化导致旧部门失效时调用；关键入参为 scenario、来自采购类型选项的 purchaseType，以及同一次 list_procurement_purchase_types 响应的 purchaseTypeOptionSetId。输出部门 options 和与当前选择组合绑定的部门 optionSetId；选中的 options[].value 作为 departmentCode，optionSetId 必须原样传给专项政策查询及 request.selectionContext.departmentOptionSetId。真实调用执行一次 GET /api/procurement/options/departments，只读、幂等且会拒绝过期或错配来源；切换场景或类型后必须重新查询。",
    inputSchema: z.object({
      scenario,
      purchaseType,
      purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).describe("必须原样使用 list_procurement_purchase_types 为同一 scenario 返回的 optionSetId。"),
    }).strict(),
    outputSchema: resultSchema(departmentsDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f05", input, "http", "read");
    return response(await listProcurementDepartments(input, runtimeContext()));
  });

  server.registerTool("get_form_procurement_policy_fields", {
    title: "采购申请：查询当前选择组合的专项政策字段",
    description: "面向企业采购申请创建业务，查询当前场景、采购类型和申请部门组合对应的 18 个专项政策要求字段。Agent 在收集 sections.scenarioRequirements、解释当前组合的合规要求，或选择链任一项变化后调用；关键入参为 scenario、purchaseType、departmentCode，以及分别来自采购类型和部门响应的两个 optionSetId。输出固定 view=form、政策 requestId、选择回显和 policies 字段元数据；应用 policies 收集实际值写入 request.sections.scenarioRequirements，并把 requestId 原样写入 request.selectionContext.policyRequestId。真实调用执行一次 GET /api/procurement/policies?view=form，只读、幂等且会校验全部选择同源。",
    inputSchema: z.object({
      scenario,
      purchaseType,
      purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).describe("list_procurement_purchase_types 为同一 scenario 返回的 optionSetId。"),
      departmentCode: z.string().regex(/^DPT-\d{3}$/).describe("从 list_procurement_departments.options 选择的部门 value。"),
      departmentOptionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/).describe("list_procurement_departments 为同一 scenario/purchaseType 返回的 optionSetId。"),
    }).strict(),
    outputSchema: resultSchema(policyFieldsDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f06", input, "http", "read");
    return response(await getFormProcurementPolicyFields(input, runtimeContext()));
  });

  server.registerTool("upload_procurement_attachment", {
    title: "采购申请：上传单个申请附件并获取引用 Token",
    description: "面向企业采购申请创建业务，把用户明确要求附加且已由 Host 确认的一份文件上传为可在申请正文中引用的附件 Token。仅当 ProcurementRequest 的采购需求附件、组织资质文件或政策支持材料需要新增文件时调用；关键入参为纯文件名 fileName、允许的 mediaType 和文件字节的 contentBase64，不接受也不读取 filePath。输出 READY 状态的 token、文件名、媒体类型和接收字节数，token 可写入 request.sections 下对应附件数组。真实调用单次执行 POST multipart/form-data /api/uploads，会创建附件 Token，非只读、非幂等且禁止自动重试；调用前 Host 必须确认文件名、媒体类型、内容摘要和上传目标。",
    inputSchema: z.object({
      fileName: z.string().min(1).max(120).regex(/^[^/\\]+$/).describe("不含 / 或 \\ 的纯文件名，1 至 120 字符；不能传目录或本地路径。"),
      mediaType: z.enum(["text/plain", "application/pdf", "image/png"]).describe("文件媒体类型，只允许 text/plain、application/pdf、image/png。"),
      contentBase64: z.string().min(4).max(349528).describe("文件原始字节的规范 base64；解码后必须为 1 至 262144 字节。"),
    }).strict(),
    outputSchema: resultSchema(uploadDataSchema, 201),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f07", input, "http", "create");
    return response(await uploadProcurementAttachment(input, runtimeContext()));
  });

  server.registerTool("validate_procurement_request", {
    title: "采购申请：校验完整申请并生成创建凭证",
    description: "面向企业采购申请创建业务，对准备提交的完整 ProcurementRequest 执行结构、选择来源、附件 Token 和业务可接受性校验。用户已补齐基础申请、组织合作档案和专项政策三个各 18 字段的 section，并准备进入最终创建确认前调用；唯一入参 request 必须包含当前 scenario、purchaseType、departmentCode、三个同源 selectionContext 标识及全部实际业务值。成功输出 valid=true、ACCEPTABLE 和与该 request 正文绑定的 checkId，checkId 必须作为 create_procurement_request.validationCheckId 且创建时 request 不得发生任何变化。真实调用执行一次 POST JSON /api/procurement-requests/validate，只读、幂等且不创建采购申请记录；业务拒绝以 Tool 执行错误返回。",
    inputSchema: z.object({
      request: procurementRequest,
    }).strict(),
    outputSchema: resultSchema(validationDataSchema),
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f08", input, "http", "read");
    return response(await validateProcurementRequest(input, runtimeContext()));
  });

  server.registerTool("create_procurement_request", {
    title: "采购申请：使用校验凭证创建申请记录",
    description: "面向企业采购申请创建业务，在用户明确要求提交且 Host 完成最终确认后，创建一条已经校验的采购申请记录。仅在 validate_procurement_request 对完全相同的 ProcurementRequest 成功校验后调用；关键入参为未改动的完整 request 和该次校验返回的 validationCheckId，二者必须同源。成功输出唯一 receiptId、CREATED 状态和 createdAt，可用于向用户确认创建结果或后续查询回执。真实调用单次执行 POST JSON /api/procurement-requests，并通过 x-validation-check-id 传递凭证；该操作有外部写入副作用、非幂等、最多调用一次，调用前 Host 必须确认目标、正文摘要、request digest、checkId 和不重试规则，冲突、超时、断连或结果未知时均禁止自动重试。",
    inputSchema: z.object({
      request: procurementRequest,
      validationCheckId: z.string().regex(/^chk_[a-f0-9]{16}$/).describe("validate_procurement_request 为完全相同 request 返回的 checkId；禁止复用到不同正文。"),
    }).strict(),
    outputSchema: resultSchema(createDataSchema, 201),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f09", input, "http", "create");
    return response(await createProcurementRequest(input, runtimeContext()));
  });

  return server;
}

export async function runServer() {
  await createServer().connect(new StdioServerTransport());
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runServer();
}
