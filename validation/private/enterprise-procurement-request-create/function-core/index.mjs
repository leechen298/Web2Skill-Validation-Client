const scenarios = Object.freeze([
  { label: "常规采购", value: "routine" },
  { label: "紧急采购", value: "urgent" },
  { label: "创新项目采购", value: "innovation" },
]);
const purchaseTypesByScenario = Object.freeze({ routine: ["goods", "services", "framework"], urgent: ["goods", "services"], innovation: ["services", "framework"] });
const allowedMediaTypes = new Set(["text/plain", "application/pdf", "image/png"]);
const baseApplicationFields = Object.freeze([
  { fieldKey: "suggestedSupplier", family: "AutoComplete", label: "建议供应商", required: true, placeholder: "输入供应商名称或简称", options: [{ label: "华辰精密制造", value: "华辰精密制造" }, { label: "远景工业服务", value: "远景工业服务" }, { label: "海岳数字科技", value: "海岳数字科技" }] },
  { fieldKey: "categoryPath", family: "Cascader", label: "采购分类", required: true, placeholder: "选择采购分类", options: [{ label: "生产物料", value: "material" }, { label: "机械加工件", value: "machining", parentValue: "material" }, { label: "电子元器件", value: "electronic", parentValue: "material" }, { label: "企业服务", value: "service" }, { label: "技术服务", value: "technical", parentValue: "service" }, { label: "物流服务", value: "logistics", parentValue: "service" }] },
  { fieldKey: "complianceRequirements", family: "Checkbox", label: "合规要求", required: true, options: [{ label: "质量体系认证", value: "quality" }, { label: "环境体系认证", value: "environment" }, { label: "信息安全认证", value: "security" }] },
  { fieldKey: "priorityColor", family: "ColorPicker", label: "项目标识色", required: true, presets: [{ label: "标准蓝", value: "#1677ff" }, { label: "关注橙", value: "#fa8c16" }, { label: "紧急红", value: "#f5222d" }], defaultValue: "#1677ff" },
  { fieldKey: "neededDate", family: "DatePicker", label: "期望交付日期", required: true, placeholder: "选择期望交付日期", format: "YYYY-MM-DD", presets: [{ label: "本周五", value: "2026-07-17" }, { label: "本月底", value: "2026-07-31" }] },
  { fieldKey: "requestTitle", family: "Input", label: "采购项目名称", required: true, placeholder: "例如：第三季度生产线备件采购", max: 120 },
  { fieldKey: "estimatedAmount", family: "InputNumber", label: "预计采购金额", required: true, min: 1, max: 100000000, step: 1000 },
  { fieldKey: "stakeholderMentions", family: "Mentions", label: "协同团队", required: true, placeholder: "输入 @ 提及协同团队", options: [{ label: "采购运营组", value: "采购运营组" }, { label: "质量管理组", value: "质量管理组" }, { label: "信息安全组", value: "信息安全组" }] },
  { fieldKey: "procurementMode", family: "Radio", label: "采购方式", required: true, options: [{ label: "询比价", value: "inquiry" }, { label: "竞争性谈判", value: "negotiation" }, { label: "单一来源", value: "single-source" }] },
  { fieldKey: "importanceRating", family: "Rate", label: "项目重要程度", required: true, min: 0, max: 5, step: 0.5 },
  { fieldKey: "costCenter", family: "Select", label: "成本中心", required: true, placeholder: "选择成本中心", options: [{ label: "生产运营中心", value: "CC-110" }, { label: "产品研发中心", value: "CC-220" }, { label: "企业服务中心", value: "CC-330" }] },
  { fieldKey: "budgetRange", family: "Slider", label: "预算执行区间", required: true, min: 0, max: 100, step: 10, marks: [{ value: 0, label: "0%" }, { value: 50, label: "50%" }, { value: 100, label: "100%" }], defaultValue: [20, 80] },
  { fieldKey: "urgentDelivery", family: "Switch", label: "是否要求加急交付", required: true, options: [{ label: "加急", value: "true" }, { label: "常规", value: "false" }], defaultValue: false },
  { fieldKey: "deliveryTime", family: "TimePicker", label: "每日收货截止时间", required: true, placeholder: "选择收货时间", format: "HH:mm", step: 15, presets: [{ label: "上午收货", value: "10:00" }, { label: "下午收货", value: "16:00" }] },
  { fieldKey: "evaluationMembers", family: "Transfer", label: "采购评审成员", required: true, options: [{ label: "采购负责人", value: "buyer-lead" }, { label: "质量工程师", value: "quality-engineer" }, { label: "财务经理", value: "finance-manager" }, { label: "需求部门负责人", value: "owner-lead" }] },
  { fieldKey: "ownerDepartment", family: "TreeSelect", label: "需求部门", required: true, placeholder: "选择需求部门", options: [{ label: "制造中心", value: "DPT-100" }, { label: "结构件事业部", value: "DPT-101", parentValue: "DPT-100" }, { label: "电子事业部", value: "DPT-102", parentValue: "DPT-100" }, { label: "职能中心", value: "DPT-200" }, { label: "信息技术部", value: "DPT-201", parentValue: "DPT-200" }] },
  { fieldKey: "attachments", family: "Upload", label: "采购需求附件", required: false, accept: ["application/pdf", "image/png", "text/plain"], maxFiles: 3, maxBytes: 262144 },
  { fieldKey: "justification", family: "Textarea", label: "采购背景与准入说明", required: true, placeholder: "说明采购背景、交付范围、供应商准入原因和验收要求", max: 1000 },
]);

function plainObject(value, message = "invalid input") {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(message);
  return value;
}

function exactKeys(input, allowed) {
  plainObject(input);
  if (Object.keys(input).some((key) => !allowed.has(key))) throw new Error("invalid input");
}

function requiredString(value, pattern) {
  if (typeof value !== "string" || value.length === 0 || (pattern && !pattern.test(value))) throw new Error("invalid input");
  return value;
}

async function requestJson(url, init, expectedStatus, context) {
  const response = await (context.fetch ?? fetch)(url, init);
  if (response.status !== expectedStatus) throw new Error("request failed");
  const data = await response.json();
  plainObject(data, "invalid response");
  if ("error" in data || "failure" in data) throw new Error("business failure output");
  return { status: response.status, data };
}

function assertOptions(data) {
  if (!Array.isArray(data.options) || data.options.length === 0 || typeof data.optionSetId !== "string") throw new Error("invalid response");
}

function assertScenarioAndType(scenario, purchaseType, optionSetId) {
  if (!purchaseTypesByScenario[scenario]?.includes(purchaseType) || optionSetId !== `ptset_${scenario}_202607`) throw new Error("invalid input");
}

export async function listProcurementScenarios(input = {}) {
  exactKeys(input, new Set());
  return { status: 200, data: { options: structuredClone(scenarios) } };
}

export async function getBaseApplicationFields(input = {}) {
  exactKeys(input, new Set());
  return { status: 200, data: { fields: structuredClone(baseApplicationFields) } };
}

export async function getOrganizationProfileFields(input = {}, context = {}) {
  exactKeys(input, new Set());
  const result = await requestJson("http://validation.invalid/api/workbench/context?view=form", { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (result.data.view !== "form" || typeof result.data.requestId !== "string" || !Array.isArray(result.data.profile) || result.data.profile.length !== 18) throw new Error("invalid response");
  return result;
}

export async function listProcurementPurchaseTypes(input, context = {}) {
  exactKeys(input, new Set(["scenario"]));
  const scenario = requiredString(input.scenario);
  if (!Object.hasOwn(purchaseTypesByScenario, scenario)) throw new Error("invalid input");
  const url = new URL("http://validation.invalid/api/procurement/options/purchase-types");
  url.searchParams.set("scenario", scenario);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  assertOptions(result.data);
  if (result.data.scenario !== scenario) throw new Error("invalid response");
  return result;
}

export async function listProcurementDepartments(input, context = {}) {
  exactKeys(input, new Set(["scenario", "purchaseType", "purchaseTypeOptionSetId"]));
  const scenario = requiredString(input.scenario);
  const purchaseType = requiredString(input.purchaseType);
  const optionSetId = requiredString(input.purchaseTypeOptionSetId);
  assertScenarioAndType(scenario, purchaseType, optionSetId);
  const url = new URL("http://validation.invalid/api/procurement/options/departments");
  for (const [key, value] of Object.entries({ scenario, purchaseType, purchaseTypeOptionSetId: optionSetId })) url.searchParams.set(key, value);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  assertOptions(result.data);
  if (result.data.scenario !== scenario || result.data.purchaseType !== purchaseType || result.data.optionSetId !== `deptset_${scenario}_${purchaseType}_202607`) throw new Error("invalid response");
  return result;
}

export async function getFormProcurementPolicyFields(input, context = {}) {
  exactKeys(input, new Set(["scenario", "purchaseType", "purchaseTypeOptionSetId", "departmentCode", "departmentOptionSetId"]));
  const scenario = requiredString(input.scenario);
  const purchaseType = requiredString(input.purchaseType);
  const purchaseTypeOptionSetId = requiredString(input.purchaseTypeOptionSetId);
  const departmentCode = requiredString(input.departmentCode, /^DPT-\d{3}$/);
  const departmentOptionSetId = requiredString(input.departmentOptionSetId);
  assertScenarioAndType(scenario, purchaseType, purchaseTypeOptionSetId);
  if (departmentOptionSetId !== `deptset_${scenario}_${purchaseType}_202607`) throw new Error("invalid input");
  const url = new URL("http://validation.invalid/api/procurement/policies?view=form");
  for (const [key, value] of Object.entries({ scenario, purchaseType, purchaseTypeOptionSetId, departmentCode, departmentOptionSetId })) url.searchParams.set(key, value);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (result.data.view !== "form" || result.data.scenario !== scenario || result.data.purchaseType !== purchaseType || typeof result.data.requestId !== "string" || !Array.isArray(result.data.policies) || result.data.policies.length !== 18) throw new Error("invalid response");
  return result;
}

function decodeApprovedFile(input) {
  exactKeys(input, new Set(["fileName", "mediaType", "contentBase64"]));
  const fileName = requiredString(input.fileName);
  const mediaType = requiredString(input.mediaType);
  const contentBase64 = requiredString(input.contentBase64);
  if (fileName.length > 120 || fileName.includes("/") || fileName.includes("\\") || fileName === "." || fileName === ".." || !allowedMediaTypes.has(mediaType)) throw new Error("invalid input");
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(contentBase64)) throw new Error("invalid input");
  const bytes = Buffer.from(contentBase64, "base64");
  if (bytes.length === 0 || bytes.length > 262_144 || bytes.toString("base64") !== contentBase64) throw new Error("invalid input");
  return { fileName, mediaType, bytes };
}

export async function uploadProcurementAttachment(input, context = {}) {
  const { fileName, mediaType, bytes } = decodeApprovedFile(input);
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: mediaType }), fileName);
  const result = await requestJson("http://validation.invalid/api/uploads", { method: "POST", headers: { accept: "application/json" }, body: form }, 201, context);
  if (!/^upl_[a-f0-9]{16}$/.test(result.data.token) || result.data.fileName !== fileName || result.data.mediaType !== mediaType || result.data.size !== bytes.length || result.data.status !== "READY") throw new Error("invalid response");
  return result;
}

function assertTokenArray(value, max) {
  if (!Array.isArray(value) || value.length > max || value.some((token) => typeof token !== "string" || !/^upl_[a-f0-9]{16}$/.test(token))) throw new Error("invalid request");
}

function validateRequestObject(value) {
  const request = plainObject(value, "invalid request");
  const topKeys = new Set(["scenario", "purchaseType", "requestTitle", "requesterName", "departmentCode", "estimatedAmount", "selectionContext", "sections"]);
  if (Object.keys(request).some((key) => !topKeys.has(key))) throw new Error("invalid request");
  const scenario = requiredString(request.scenario);
  const purchaseType = requiredString(request.purchaseType);
  const requestTitle = requiredString(request.requestTitle);
  requiredString(request.requesterName);
  const departmentCode = requiredString(request.departmentCode, /^DPT-\d{3}$/);
  if (requestTitle.trim().length < 4 || requestTitle.trim().length > 120 || typeof request.estimatedAmount !== "number" || !Number.isFinite(request.estimatedAmount) || request.estimatedAmount <= 0 || request.estimatedAmount > 100_000_000) throw new Error("invalid request");
  const selection = plainObject(request.selectionContext, "invalid request");
  assertScenarioAndType(scenario, purchaseType, selection.purchaseTypeOptionSetId);
  if (selection.departmentOptionSetId !== `deptset_${scenario}_${purchaseType}_202607` || selection.policyRequestId !== `pol_form_${scenario}_${purchaseType}_${departmentCode}_202607`) throw new Error("invalid request");
  const sections = plainObject(request.sections, "invalid request");
  const base = plainObject(sections.baseApplication, "invalid request");
  const profile = plainObject(sections.organizationProfile, "invalid request");
  const policy = plainObject(sections.scenarioRequirements, "invalid request");
  if (base.requestTitle !== requestTitle || base.estimatedAmount !== request.estimatedAmount) throw new Error("invalid request");
  if (!Array.isArray(policy.permittedLeadTime) || policy.permittedLeadTime.length !== 2 || !policy.permittedLeadTime.every(Number.isFinite) || policy.permittedLeadTime[0] > policy.permittedLeadTime[1]) throw new Error("invalid request");
  assertTokenArray(base.attachments, 3);
  assertTokenArray(profile.qualificationFiles, 5);
  assertTokenArray(policy.supportingDocuments, 5);
  return request;
}

export async function validateProcurementRequest(input, context = {}) {
  exactKeys(input, new Set(["request"]));
  const request = validateRequestObject(input.request);
  const result = await requestJson("http://validation.invalid/api/procurement-requests/validate", { method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify(request) }, 200, context);
  if (result.data.valid !== true || result.data.result !== "ACCEPTABLE" || typeof result.data.checkId !== "string" || !/^chk_[a-f0-9]{16}$/.test(result.data.checkId)) throw new Error("business validation failed");
  return result;
}

export async function createProcurementRequest(input, context = {}) {
  exactKeys(input, new Set(["request", "validationCheckId"]));
  const request = validateRequestObject(input.request);
  const validationCheckId = requiredString(input.validationCheckId, /^chk_[a-f0-9]{16}$/);
  const result = await requestJson("http://validation.invalid/api/procurement-requests", { method: "POST", headers: { accept: "application/json", "content-type": "application/json", "x-validation-check-id": validationCheckId }, body: JSON.stringify(request) }, 201, context);
  if (typeof result.data.receiptId !== "string" || !/^PR-[A-F0-9]{12}$/.test(result.data.receiptId) || result.data.status !== "CREATED" || typeof result.data.createdAt !== "string" || Number.isNaN(Date.parse(result.data.createdAt))) throw new Error("invalid create output");
  return result;
}
