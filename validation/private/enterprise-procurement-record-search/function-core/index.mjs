const scenarios = Object.freeze([
  { label: "常规采购", value: "routine" },
  { label: "紧急采购", value: "urgent" },
  { label: "创新项目采购", value: "innovation" },
]);
const provinces = Object.freeze([
  { label: "上海", value: "shanghai" },
  { label: "江苏", value: "jiangsu" },
  { label: "广东", value: "guangdong" },
  { label: "浙江", value: "zhejiang" },
]);
const purchaseTypesByScenario = Object.freeze({
  routine: ["goods", "services", "framework"],
  urgent: ["goods", "services"],
  innovation: ["services", "framework"],
});
const citiesByProvince = Object.freeze({
  shanghai: ["shanghai-pudong", "shanghai-minhang", "shanghai-jiading"],
  jiangsu: ["jiangsu-nanjing", "jiangsu-suzhou", "jiangsu-wuxi"],
  guangdong: ["guangdong-guangzhou", "guangdong-shenzhen", "guangdong-foshan"],
  zhejiang: ["zhejiang-hangzhou", "zhejiang-ningbo", "zhejiang-jiaxing"],
});
const filterKeys = new Set([
  "recommendation", "minCapacity", "spendLimit", "category", "regionPath", "certifications",
  "cooperationMode", "registeredFrom", "registeredTo", "deliveryTime", "ownerUnit", "serviceTags",
  "stakeholderMention", "qualityRating", "leadTimeRange", "urgent", "brandColor", "attachmentToken",
]);
const sortKeys = new Set(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]);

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
  const fetcher = context.fetch ?? fetch;
  const response = await fetcher(url, init);
  if (response.status !== expectedStatus) throw new Error("request failed");
  const data = await response.json();
  plainObject(data, "invalid response");
  if ("error" in data || "failure" in data) throw new Error("business failure output");
  return { status: response.status, data };
}

function assertOptions(data, collectionKey = "options") {
  if (!Array.isArray(data[collectionKey]) || data[collectionKey].length === 0) throw new Error("invalid response");
}

export async function listProcurementScenarios(input = {}) {
  exactKeys(input, new Set());
  return { status: 200, data: { options: structuredClone(scenarios) } };
}

export async function listServiceProvinces(input = {}) {
  exactKeys(input, new Set());
  return { status: 200, data: { options: structuredClone(provinces) } };
}

export async function getSupplierTableContext(input = {}, context = {}) {
  exactKeys(input, new Set());
  const result = await requestJson("http://validation.invalid/api/workbench/context?view=table", { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (result.data.view !== "table" || typeof result.data.requestId !== "string" || !Array.isArray(result.data.profile)) throw new Error("invalid response");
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
  if (result.data.scenario !== scenario || typeof result.data.optionSetId !== "string") throw new Error("invalid response");
  return result;
}

export async function getTableProcurementPolicyFields(input, context = {}) {
  exactKeys(input, new Set(["scenario", "purchaseType", "purchaseTypeOptionSetId"]));
  const scenario = requiredString(input.scenario);
  const purchaseType = requiredString(input.purchaseType);
  const optionSetId = requiredString(input.purchaseTypeOptionSetId, /^ptset_(routine|urgent|innovation)_202607$/);
  if (!purchaseTypesByScenario[scenario]?.includes(purchaseType) || optionSetId !== `ptset_${scenario}_202607`) throw new Error("invalid input");
  const url = new URL("http://validation.invalid/api/procurement/policies?view=table");
  url.searchParams.set("scenario", scenario);
  url.searchParams.set("purchaseType", purchaseType);
  url.searchParams.set("purchaseTypeOptionSetId", optionSetId);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (result.data.view !== "table" || result.data.scenario !== scenario || result.data.purchaseType !== purchaseType || typeof result.data.requestId !== "string" || !Array.isArray(result.data.policies)) throw new Error("invalid response");
  return result;
}

export async function listServiceCities(input, context = {}) {
  exactKeys(input, new Set(["province"]));
  const province = requiredString(input.province);
  if (!Object.hasOwn(citiesByProvince, province)) throw new Error("invalid input");
  const url = new URL("http://validation.invalid/api/service-locations/cities");
  url.searchParams.set("province", province);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  assertOptions(result.data, "cities");
  if (result.data.province !== province || result.data.optionSetId !== `cityset_${province}_202607`) throw new Error("invalid response");
  return result;
}

function appendQuery(url, key, value) {
  if (value === undefined) return;
  if (Array.isArray(value)) url.searchParams.set(key, value.join(","));
  else if (["string", "number", "boolean"].includes(typeof value)) url.searchParams.set(key, String(value));
  else throw new Error("invalid input");
}

export async function searchSuppliers(input = {}, context = {}) {
  const allowed = new Set(["keyword", "scenario", "purchaseType", "purchaseTypeOptionSetId", "policyRequestId", "serviceProvince", "serviceCity", "serviceCityOptionSetId", "filters", "page", "pageSize", "sortBy", "sortOrder"]);
  exactKeys(input, allowed);
  const filters = input.filters === undefined ? {} : plainObject(input.filters);
  if (Object.keys(filters).some((key) => !filterKeys.has(key))) throw new Error("invalid input");
  const hasProcurement = [input.scenario, input.purchaseType, input.purchaseTypeOptionSetId, input.policyRequestId].some((value) => value !== undefined);
  if (hasProcurement) {
    const scenario = requiredString(input.scenario);
    const purchaseType = requiredString(input.purchaseType);
    if (!purchaseTypesByScenario[scenario]?.includes(purchaseType) || input.purchaseTypeOptionSetId !== `ptset_${scenario}_202607` || input.policyRequestId !== `pol_table_${scenario}_${purchaseType}_catalog_202607`) throw new Error("invalid input");
  }
  const hasLocation = [input.serviceProvince, input.serviceCity, input.serviceCityOptionSetId].some((value) => value !== undefined);
  if (hasLocation) {
    const province = requiredString(input.serviceProvince);
    const city = requiredString(input.serviceCity);
    if (!citiesByProvince[province]?.includes(city) || input.serviceCityOptionSetId !== `cityset_${province}_202607`) throw new Error("invalid input");
  }
  const page = input.page ?? 1;
  const pageSize = input.pageSize ?? 10;
  const sortBy = input.sortBy ?? "registeredAt";
  const sortOrder = input.sortOrder ?? "descend";
  if (!Number.isInteger(page) || page < 1 || page > 1000 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50 || !sortKeys.has(sortBy) || !["ascend", "descend"].includes(sortOrder)) throw new Error("invalid input");
  const url = new URL("http://validation.invalid/api/suppliers");
  for (const key of ["keyword", "scenario", "purchaseType", "purchaseTypeOptionSetId", "policyRequestId", "serviceProvince", "serviceCity", "serviceCityOptionSetId"]) appendQuery(url, key, input[key]);
  for (const [key, value] of Object.entries(filters)) appendQuery(url, key, value);
  appendQuery(url, "page", page);
  appendQuery(url, "pageSize", pageSize);
  appendQuery(url, "sortBy", sortBy);
  appendQuery(url, "sortOrder", sortOrder);
  const result = await requestJson(url, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (!Array.isArray(result.data.items) || !Number.isInteger(result.data.total) || result.data.page !== page || result.data.pageSize !== pageSize || result.data.sort?.by !== sortBy || result.data.sort?.order !== sortOrder) throw new Error("invalid response");
  return result;
}

export async function getSupplierDetail(input, context = {}) {
  exactKeys(input, new Set(["supplierId"]));
  const supplierId = requiredString(input.supplierId, /^SUP-\d{3}$/);
  const result = await requestJson(`http://validation.invalid/api/suppliers/${encodeURIComponent(supplierId)}`, { method: "GET", headers: { accept: "application/json" } }, 200, context);
  if (result.data.supplier?.id !== supplierId || typeof result.data.supplier?.code !== "string" || typeof result.data.supplier?.name !== "string" || typeof result.data.supplier?.status !== "string") throw new Error("invalid response");
  return result;
}
