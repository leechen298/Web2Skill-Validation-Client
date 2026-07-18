import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listProcurementScenarios, listServiceProvinces, getSupplierTableContext, listProcurementPurchaseTypes, getTableProcurementPolicyFields, listServiceCities, searchSuppliers, getSupplierDetail } from "../function-core/index.mjs";

const scenario = z.enum(["routine", "urgent", "innovation"]);
const purchaseType = z.enum(["goods", "services", "framework"]);
const province = z.enum(["shanghai", "jiangsu", "guangdong", "zhejiang"]);
const city = z.enum(["shanghai-pudong", "shanghai-minhang", "shanghai-jiading", "jiangsu-nanjing", "jiangsu-suzhou", "jiangsu-wuxi", "guangdong-guangzhou", "guangdong-shenzhen", "guangdong-foshan", "zhejiang-hangzhou", "zhejiang-ningbo", "zhejiang-jiaxing"]);
const readAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
const runtimeContext = () => ({ fetch: (url, init) => { const target = new URL(url); if (target.origin !== "http://validation.invalid") throw new Error("target rejected"); target.protocol = "http:"; target.hostname = "127.0.0.1"; target.port = "4391"; return fetch(target, init); } });
const response = (result) => ({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
const dry = (_capabilityId, input, kind) => response({
  dryRun: true,
  validatedInput: input,
  operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
  operationSummary: { stepCount: kind === "http" ? 1 : 0, methods: kind === "http" ? ["GET"] : [], targetOrigins: kind === "http" ? ["http://127.0.0.1:4391"] : [], attachmentCount: 0 },
});

export function createServer() {
  const server = new McpServer({ name: "enterprise-procurement-record-search", version: "2.0.0" });
  server.registerTool("list_procurement_scenarios", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t01", input, "local"); return response(await listProcurementScenarios(input)); });
  server.registerTool("list_service_provinces", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t02", input, "local"); return response(await listServiceProvinces(input)); });
  server.registerTool("get_supplier_table_context", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t03", input, "http"); return response(await getSupplierTableContext(input, runtimeContext())); });
  server.registerTool("list_procurement_purchase_types", { inputSchema: z.object({ scenario }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t04", input, "http"); return response(await listProcurementPurchaseTypes(input, runtimeContext())); });
  server.registerTool("get_table_procurement_policy_fields", { inputSchema: z.object({ scenario, purchaseType, purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/) }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t05", input, "http"); return response(await getTableProcurementPolicyFields(input, runtimeContext())); });
  server.registerTool("list_service_cities", { inputSchema: z.object({ province }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t06", input, "http"); return response(await listServiceCities(input, runtimeContext())); });
  server.registerTool("search_suppliers", { inputSchema: z.object({ keyword: z.string().optional(), scenario: scenario.optional(), purchaseType: purchaseType.optional(), purchaseTypeOptionSetId: z.string().optional(), policyRequestId: z.string().optional(), serviceProvince: province.optional(), serviceCity: city.optional(), serviceCityOptionSetId: z.string().optional(), filters: z.record(z.string(), z.unknown()).optional(), page: z.number().int().optional(), pageSize: z.number().int().optional(), sortBy: z.enum(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]).optional(), sortOrder: z.enum(["ascend", "descend"]).optional() }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t07", input, "http"); return response(await searchSuppliers(input, runtimeContext())); });
  server.registerTool("get_supplier_detail", { inputSchema: z.object({ supplierId: z.string().regex(/^SUP-\d{3}$/) }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("t08", input, "http"); return response(await getSupplierDetail(input, runtimeContext())); });
  return server;
}

export async function runServer() { await createServer().connect(new StdioServerTransport()); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runServer();
