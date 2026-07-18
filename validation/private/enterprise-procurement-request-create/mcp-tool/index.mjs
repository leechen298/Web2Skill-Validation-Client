import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listProcurementScenarios, getBaseApplicationFields, getOrganizationProfileFields, listProcurementPurchaseTypes, listProcurementDepartments, getFormProcurementPolicyFields, uploadProcurementAttachment, validateProcurementRequest, createProcurementRequest } from "../function-core/index.mjs";

const scenario = z.enum(["routine", "urgent", "innovation"]);
const purchaseType = z.enum(["goods", "services", "framework"]);
const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };
const upload = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
const create = { readOnlyHint: false, destructiveHint: false, idempotentHint: false };
const runtimeContext = () => ({ fetch: (url, init) => { const target = new URL(url); if (target.origin !== "http://validation.invalid") throw new Error("target rejected"); target.protocol = "http:"; target.hostname = "127.0.0.1"; target.port = "4391"; return fetch(target, init); } });
const response = (result) => ({ content: [{ type: "text", text: JSON.stringify(result) }], structuredContent: result });
const dry = (capabilityId, input, kind, sideEffect) => {
  const isHttp = kind === "http";
  const isPost = ["f07", "f08", "f09"].includes(capabilityId);
  return response({
    dryRun: true,
    validatedInput: input,
    operationPolicy: { authentication: "none", sideEffect, readOnly: sideEffect === "read", automaticRetry: false },
    operationSummary: { stepCount: isHttp ? 1 : 0, methods: isHttp ? [isPost ? "POST" : "GET"] : [], targetOrigins: isHttp ? ["http://127.0.0.1:4391"] : [], attachmentCount: capabilityId === "f07" ? 1 : 0 },
  });
};

export function createServer() {
  const server = new McpServer({ name: "enterprise-procurement-request-create", version: "2.0.0" });
  server.registerTool("list_procurement_scenarios", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f01", input, "local", "read"); return response(await listProcurementScenarios(input)); });
  server.registerTool("get_base_application_fields", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f02", input, "local", "read"); return response(await getBaseApplicationFields(input)); });
  server.registerTool("get_organization_profile_fields", { inputSchema: z.object({}).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f03", input, "http", "read"); return response(await getOrganizationProfileFields(input, runtimeContext())); });
  server.registerTool("list_procurement_purchase_types", { inputSchema: z.object({ scenario }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f04", input, "http", "read"); return response(await listProcurementPurchaseTypes(input, runtimeContext())); });
  server.registerTool("list_procurement_departments", { inputSchema: z.object({ scenario, purchaseType, purchaseTypeOptionSetId: z.string() }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f05", input, "http", "read"); return response(await listProcurementDepartments(input, runtimeContext())); });
  server.registerTool("get_form_procurement_policy_fields", { inputSchema: z.object({ scenario, purchaseType, purchaseTypeOptionSetId: z.string(), departmentCode: z.string().regex(/^DPT-\d{3}$/), departmentOptionSetId: z.string() }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f06", input, "http", "read"); return response(await getFormProcurementPolicyFields(input, runtimeContext())); });
  server.registerTool("upload_procurement_attachment", { inputSchema: z.object({ fileName: z.string().min(1).max(120).regex(/^[^/\\]+$/), mediaType: z.enum(["text/plain", "application/pdf", "image/png"]), contentBase64: z.string().min(4).max(349528) }).strict(), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f07", input, "http", "create", true); return response(await uploadProcurementAttachment(input, runtimeContext())); });
  server.registerTool("validate_procurement_request", { inputSchema: z.object({ request: z.record(z.string(), z.unknown()) }).strict(), annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f08", input, "http", "read"); return response(await validateProcurementRequest(input, runtimeContext())); });
  server.registerTool("create_procurement_request", { inputSchema: z.object({ request: z.record(z.string(), z.unknown()), validationCheckId: z.string().regex(/^chk_[a-f0-9]{16}$/) }).strict(), annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false } }, async (input) => { if (process.env.WEB2SKILL_DRY_RUN === "1") return dry("f09", input, "http", "create", true); return response(await createProcurementRequest(input, runtimeContext())); });
  return server;
}

export async function runServer() { await createServer().connect(new StdioServerTransport()); }
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await runServer();
