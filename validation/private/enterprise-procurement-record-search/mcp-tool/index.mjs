import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listProcurementScenarios, listServiceProvinces, getSupplierTableContext, listProcurementPurchaseTypes, getTableProcurementPolicyFields, listServiceCities, searchSuppliers, getSupplierDetail } from "../function-core/index.mjs";

const scenario = z.enum(["routine", "urgent", "innovation"]).describe("采购场景代码；必须来自 list_procurement_scenarios 返回的 value");
const purchaseType = z.enum(["goods", "services", "framework"]).describe("采购类型代码；必须属于当前采购场景返回的选项");
const province = z.enum(["shanghai", "jiangsu", "guangdong", "zhejiang"]).describe("服务省份代码；必须来自 list_service_provinces 返回的 value");
const city = z.enum(["shanghai-pudong", "shanghai-minhang", "shanghai-jiading", "jiangsu-nanjing", "jiangsu-suzhou", "jiangsu-wuxi", "guangdong-guangzhou", "guangdong-shenzhen", "guangdong-foshan", "zhejiang-hangzhou", "zhejiang-ningbo", "zhejiang-jiaxing"]).describe("服务城市代码；必须属于当前省份返回的城市集合");
const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const option = z.object({
  label: z.string().describe("供用户阅读的选项名称"),
  value: z.string().describe("传给后续 Tool 的稳定选项值"),
}).strict();
const metadataField = z.object({
  fieldKey: z.string().describe("字段稳定标识"),
  family: z.string().describe("页面控件家族"),
  label: z.string().describe("字段中文名称"),
  required: z.boolean().describe("页面是否要求填写或选择"),
}).passthrough();
const supplierSummary = z.object({
  id: z.string().regex(/^SUP-\d{3}$/).describe("供应商 ID，可传给 get_supplier_detail"),
  code: z.string().regex(/^VND-\d{4}$/).describe("供应商业务编码"),
  name: z.string().describe("供应商名称"),
  category: z.string().describe("主营品类"),
  region: z.string().describe("服务区域摘要"),
  serviceCity: z.string().describe("服务城市代码"),
  scenario: scenario.describe("匹配的采购场景"),
  purchaseType: purchaseType.describe("匹配的采购类型"),
  status: z.enum(["ACTIVE", "REVIEW", "SUSPENDED"]).describe("准入状态"),
  riskLevel: z.enum(["LOW", "MEDIUM", "HIGH"]).describe("风险等级"),
  registeredAt: z.string().date().describe("准入登记日期，YYYY-MM-DD"),
  leadTimeDays: z.number().int().positive().describe("交付周期，单位为天"),
  qualityScore: z.number().min(0).max(5).describe("履约质量评分"),
  annualCapacity: z.number().int().nonnegative().describe("年度服务能力"),
  supportsUrgent: z.boolean().describe("是否支持紧急采购"),
}).strict();
const supplierDetail = supplierSummary.extend({
  address: z.string().describe("供应商地址"),
  contactName: z.string().describe("合成联系人姓名"),
  contactPhone: z.string().describe("合成联系电话"),
  certifications: z.array(z.string()).describe("资质认证代码集合"),
  serviceTags: z.array(z.string()).describe("服务标签集合"),
  cooperationMode: z.enum(["direct", "platform", "joint"]).describe("合作模式"),
  ownerUnit: z.string().describe("负责单位"),
  summary: z.string().describe("能力摘要"),
}).strict();
const dryRunData = z.object({
  dryRun: z.literal(true).describe("表示本次只校验调用，不执行真实 HTTP"),
  validatedInput: z.record(z.string(), z.unknown()).describe("通过 inputSchema 校验后的原始 arguments"),
  operationPolicy: z.object({
    authentication: z.literal("none").describe("认证方式"),
    sideEffect: z.literal("read").describe("副作用类别"),
    readOnly: z.literal(true).describe("是否只读"),
    automaticRetry: z.literal(false).describe("是否允许 MCP Server 自动重试"),
  }).strict().describe("本 Tool 的执行策略"),
  operationSummary: z.object({
    stepCount: z.number().int().min(0).max(1).describe("该 Tool 将执行的 HTTP 请求数"),
    methods: z.array(z.literal("GET")).max(1).describe("该 Tool 将使用的 HTTP 方法；本地 Tool 为空数组"),
    targetOrigins: z.array(z.string()).max(1).describe("目标 origin；本地 Tool 为空数组"),
    attachmentCount: z.literal(0).describe("本能力不发送附件"),
  }).strict().describe("不包含业务正文的执行摘要"),
}).strict();
const resultSchema = (liveData) => z.object({
  status: z.literal(200).describe("Function 成功状态"),
  data: z.union([liveData, dryRunData]).describe("正常业务结果；验证模式下为 dry-run 回执"),
}).strict();

const runtimeContext = () => ({ fetch: (url, init) => { const target = new URL(url); if (target.origin !== "http://validation.invalid") throw new Error("target rejected"); target.protocol = "http:"; target.hostname = "127.0.0.1"; target.port = "4391"; return fetch(target, init); } });
const response = (result) => ({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
const dry = (input, kind) => response({
  status: 200,
  data: {
    dryRun: true,
    validatedInput: input,
    operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
    operationSummary: { stepCount: kind === "http" ? 1 : 0, methods: kind === "http" ? ["GET"] : [], targetOrigins: kind === "http" ? ["http://127.0.0.1:4391"] : [], attachmentCount: 0 },
  },
});

const scenariosOutput = resultSchema(z.object({ options: z.array(option).min(1).describe("页面支持的采购场景") }).strict());
const provincesOutput = resultSchema(z.object({ options: z.array(option).min(1).describe("页面支持的服务省份") }).strict());
const tableContextOutput = resultSchema(z.object({
  requestId: z.string().describe("本次元数据响应标识"),
  view: z.literal("table").describe("固定为表格视图"),
  profile: z.array(metadataField).describe("高级筛选字段元数据"),
}).strict());
const purchaseTypesOutput = resultSchema(z.object({
  requestId: z.string().describe("本次选项响应标识"),
  optionSetId: z.string().describe("采购类型选项集来源标识，传给政策与搜索 Tool"),
  scenario: scenario.describe("本响应对应的采购场景"),
  options: z.array(option).min(1).describe("当前场景允许的采购类型"),
}).strict());
const policyFieldsOutput = resultSchema(z.object({
  requestId: z.string().describe("政策响应标识，可传给 search_suppliers.policyRequestId"),
  view: z.literal("table").describe("固定为表格视图"),
  scenario: scenario.describe("本响应对应的采购场景"),
  purchaseType: purchaseType.describe("本响应对应的采购类型"),
  policies: z.array(metadataField).describe("当前组合对应的政策筛选字段"),
}).strict());
const citiesOutput = resultSchema(z.object({
  requestId: z.string().describe("本次城市响应标识"),
  optionSetId: z.string().describe("城市选项集来源标识，传给 search_suppliers.serviceCityOptionSetId"),
  province: province.describe("本响应对应的服务省份"),
  cities: z.array(option).min(1).describe("当前省份允许的服务城市"),
}).strict());
const supplierSearchOutput = resultSchema(z.object({
  items: z.array(supplierSummary).describe("当前页供应商摘要；id 可传给 get_supplier_detail"),
  total: z.number().int().nonnegative().describe("符合条件的总记录数"),
  page: z.number().int().positive().describe("当前页码"),
  pageSize: z.number().int().positive().describe("每页记录数"),
  sort: z.object({ by: z.enum(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]).describe("实际排序字段"), order: z.enum(["ascend", "descend"]).describe("实际排序方向") }).strict(),
}).strict());
const supplierDetailOutput = resultSchema(z.object({ supplier: supplierDetail.describe("单个供应商完整详情") }).strict());

export function createServer() {
  const server = new McpServer({ name: "enterprise-procurement-record-search", version: "2.1.0" }, { instructions: "这些 Tool 是可独立组合的只读能力。只调用完成当前用户目标所需的最小 Tool 集；上游响应中的来源标识必须原样传给需要它的下游 Tool。" });
  server.registerTool("list_procurement_scenarios", {
    title: "供应商目录：列出可用采购场景",
    description: "用于供应商目录检索前发现可选采购场景。用户未给出场景、使用中文场景名或询问支持哪些场景时调用；无入参，返回场景 label/value 选项，选中的 value 可交给采购类型、政策字段和供应商搜索 Tool。本地读取稳定选项，不发 HTTP、无副作用。",
    inputSchema: z.object({}).strict().describe("无参数；arguments 必须为空对象"),
    outputSchema: scenariosOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "local");
    return response(await listProcurementScenarios(input));
  });
  server.registerTool("list_service_provinces", {
    title: "供应商目录：列出可用服务省份",
    description: "用于供应商目录按服务区域检索前发现可选省份。用户未给出省份、使用中文省份名或询问覆盖范围时调用；无入参，返回省份 label/value 选项，选中的 value 可交给服务城市 Tool。本地读取稳定选项，不发 HTTP、无副作用。",
    inputSchema: z.object({}).strict().describe("无参数；arguments 必须为空对象"),
    outputSchema: provincesOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "local");
    return response(await listServiceProvinces(input));
  });
  server.registerTool("get_supplier_table_context", {
    title: "供应商目录：读取高级筛选字段定义",
    description: "用于解释或构造供应商目录高级筛选条件。用户需要按推荐供应商、能力、金额、日期、风险等页面字段筛选时调用；无入参，固定通过 GET 读取 table 视图，返回 requestId 与字段元数据 profile（控件类型、选项和约束），profile 可用于向用户收集并构造 search_suppliers.filters。只读、无副作用，不返回供应商列表。",
    inputSchema: z.object({}).strict().describe("无参数；arguments 必须为空对象"),
    outputSchema: tableContextOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await getSupplierTableContext(input, runtimeContext()));
  });
  server.registerTool("list_procurement_purchase_types", {
    title: "供应商目录：按采购场景列出可用采购类型",
    description: "用于供应商目录按采购条件检索前获取指定场景允许的采购类型。输入 scenario，执行一次只读 GET，返回采购类型 label/value、响应 requestId 和来源 optionSetId；选中的 value 作为 purchaseType，optionSetId 必须原样交给政策字段或供应商搜索 Tool，不得猜测或跨场景复用。",
    inputSchema: z.object({ scenario }).strict(),
    outputSchema: purchaseTypesOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await listProcurementPurchaseTypes(input, runtimeContext()));
  });
  server.registerTool("get_table_procurement_policy_fields", {
    title: "供应商目录：读取采购政策筛选字段",
    description: "用于构造供应商目录中与场景和采购类型相关的政策筛选条件。输入 scenario、purchaseType 及同一次采购类型查询返回的 purchaseTypeOptionSetId，执行一次只读 GET，返回政策字段元数据与 requestId；该 requestId 必须原样交给带采购维度的供应商搜索 Tool。来源错配时调用失败。",
    inputSchema: z.object({
      scenario,
      purchaseType,
      purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).describe("list_procurement_purchase_types 为当前 scenario 返回的 optionSetId"),
    }).strict(),
    outputSchema: policyFieldsOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await getTableProcurementPolicyFields(input, runtimeContext()));
  });
  server.registerTool("list_service_cities", {
    title: "供应商目录：按省份列出可用服务城市",
    description: "用于供应商目录按服务区域检索前获取指定省份下可选择的城市。输入 province，执行一次只读 GET，返回城市 label/value、响应 requestId 和来源 optionSetId；选中的 value 作为 serviceCity，optionSetId 必须原样交给供应商搜索 Tool，不得跨省复用。",
    inputSchema: z.object({ province }).strict(),
    outputSchema: citiesOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await listServiceCities(input, runtimeContext()));
  });
  server.registerTool("search_suppliers", {
    title: "供应商目录：组合条件搜索、分页并排序供应商",
    description: "用于供应商目录获取候选供应商列表；关键输入支持关键词、采购场景/类型、服务省市、高级筛选、分页和排序，初始列表、修改条件、翻页或排序都调用本 Tool。执行一次只读 GET，返回 items、total、page、pageSize 和实际 sort，items[].id 可作为供应商详情 Tool 的 supplierId。采购条件与区域条件一旦使用，必须分别完整提供同源 optionSetId/requestId，不能只传部分字段。",
    inputSchema: z.object({
      keyword: z.string().trim().min(1).max(120).optional().describe("供应商名称或编码关键词"),
      scenario: scenario.optional().describe("采购场景；使用采购维度时必填"),
      purchaseType: purchaseType.optional().describe("采购类型；使用采购维度时必填"),
      purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).optional().describe("采购类型 Tool 返回的同源 optionSetId"),
      policyRequestId: z.string().regex(/^pol_table_(routine|urgent|innovation)_(goods|services|framework)_catalog_202607$/).optional().describe("政策字段 Tool 返回的同源 requestId"),
      serviceProvince: province.optional().describe("服务省份；使用区域维度时必填"),
      serviceCity: city.optional().describe("服务城市；使用区域维度时必填"),
      serviceCityOptionSetId: z.string().regex(/^cityset_(shanghai|jiangsu|guangdong|zhejiang)_202607$/).optional().describe("城市 Tool 返回的同源 optionSetId"),
      filters: z.object({
        recommendation: z.string().optional().describe("推荐供应商名称"),
        minCapacity: z.number().nonnegative().optional().describe("最低年度服务能力"),
        spendLimit: z.number().nonnegative().optional().describe("采购金额上限"),
        category: z.string().optional().describe("主营品类"),
        regionPath: z.array(z.string()).optional().describe("区域层级路径"),
        certifications: z.array(z.string()).optional().describe("所需资质代码"),
        cooperationMode: z.enum(["direct", "platform", "joint"]).optional().describe("合作模式"),
        registeredFrom: z.string().date().optional().describe("准入日期下界，YYYY-MM-DD"),
        registeredTo: z.string().date().optional().describe("准入日期上界，YYYY-MM-DD"),
        deliveryTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe("每日交付时间，HH:mm"),
        ownerUnit: z.string().optional().describe("负责单位"),
        serviceTags: z.array(z.string()).optional().describe("服务标签"),
        stakeholderMention: z.string().optional().describe("关系人 mention"),
        qualityRating: z.number().min(0).max(5).optional().describe("最低质量评分"),
        leadTimeRange: z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional().describe("允许交付天数范围 [最小值, 最大值]"),
        urgent: z.boolean().optional().describe("是否要求支持紧急采购"),
        brandColor: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional().describe("品牌标识色"),
        attachmentToken: z.string().optional().describe("附件筛选 token"),
      }).strict().optional().describe("页面高级筛选闭集；禁止传入未声明键"),
      page: z.number().int().min(1).max(1000).optional().describe("页码，默认 1"),
      pageSize: z.number().int().min(1).max(50).optional().describe("每页记录数，默认 10"),
      sortBy: z.enum(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]).optional().describe("排序字段，默认 registeredAt"),
      sortOrder: z.enum(["ascend", "descend"]).optional().describe("排序方向，默认 descend"),
    }).strict(),
    outputSchema: supplierSearchOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await searchSuppliers(input, runtimeContext()));
  });
  server.registerTool("get_supplier_detail", {
    title: "供应商目录：按供应商 ID 读取完整详情",
    description: "用于供应商目录查看单个供应商的完整档案。输入 supplierId（通常来自 search_suppliers 返回的 items[].id，也可由用户直接提供），执行一次只读 GET，返回供应商基础信息、地址、合成联系人、资质、服务标签、合作模式和能力摘要，可用于回答用户对该供应商的详情追问；ID 不存在或响应 ID 不一致时返回 Tool Execution Error。",
    inputSchema: z.object({ supplierId: z.string().regex(/^SUP-\d{3}$/).describe("供应商 ID，格式 SUP- 加三位数字") }).strict(),
    outputSchema: supplierDetailOutput,
    annotations: readAnnotations,
  }, async (input) => {
    if (process.env.WEB2SKILL_DRY_RUN === "1") return dry(input, "http");
    return response(await getSupplierDetail(input, runtimeContext()));
  });
  return server;
}

export async function runServer() { await createServer().connect(new StdioServerTransport()); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runServer();
