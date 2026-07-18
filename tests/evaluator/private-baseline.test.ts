import path from "node:path";
import { describe, expect, test } from "vitest";
import { ProcurementRequestSchema } from "../../packages/contracts/src/page-contracts.js";
import { loadPrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";

describe("private reference cases", () => {
  const privateRoot = path.join(process.cwd(), "validation/private");

  test("registers a complete supplier-catalog GET/read case as C001", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    expect(baseline.caseDefinition.alias).toBe("C001");
    expect(baseline.operation.sideEffect).toBe("read");
    expect(baseline.operation.steps.every((step) => ["GET", "HEAD"].includes(step.method))).toBe(true);
    expect(baseline.operation.steps.map((step) => decodeURIComponent(new URL(step.url).pathname))).toEqual([
      "/api/procurement/policies",
      "/api/service-locations/cities",
      "/api/suppliers",
      "/api/suppliers/{supplierId}",
    ]);
    expect(baseline.caseDefinition.expectedProvenance).toEqual(expect.arrayContaining([
      { field: "serviceProvince", source: "provided" },
      { field: "serviceCity", source: "provided" },
    ]));
    const cityStep = baseline.operation.steps.find((step) => step.stepId === "loadServiceCities");
    expect(cityStep?.bindings).toContainEqual({
      source: { kind: "input", inputName: "serviceProvince" },
      location: "query",
      path: ["province"],
    });
    const searchStep = baseline.operation.steps.find((step) => step.stepId === "searchSuppliers");
    expect(searchStep?.bindings).toEqual(expect.arrayContaining([
      { source: { kind: "input", inputName: "serviceProvince" }, location: "query", path: ["serviceProvince"] },
      { source: { kind: "input", inputName: "serviceCity" }, location: "query", path: ["serviceCity"] },
    ]));
    expect(baseline.functionCore).toContain("export async function execute");
    expect(baseline.mcpSource).toContain("StdioServerTransport");
    expect(baseline.skill).toContain("search_supplier_catalog");
  });

  test("registers a complete policy/validate/create POST case as C002", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-procurement-request-create");
    expect(baseline.caseDefinition.alias).toBe("C002");
    expect(baseline.operation.sideEffect).toBe("create");
    expect(baseline.caseDefinition.generationBoundary).toMatchObject({
      operationTransport: "json_http_chain",
      excludedCapabilities: ["multipart_upload"],
      coveredBy: ["UI_MATRIX", "EVIDENCE_COVERAGE"],
    });
    expect(baseline.operation.steps.map((step) => step.method)).toEqual(["GET", "POST", "POST"]);
    expect(baseline.operation.steps.map((step) => decodeURIComponent(new URL(step.url).pathname))).toEqual([
      "/api/procurement/policies",
      "/api/procurement-requests/validate",
      "/api/procurement-requests",
    ]);
    expect(baseline.functionCore).toContain("export async function execute");
    expect(baseline.mcpSource).toContain("create_procurement_request");
    expect(baseline.skill).toContain("## Safety");

    const validateStep = baseline.operation.steps.find((step) => step.stepId === "validateRequest");
    const body = structuredClone(validateStep?.bodyTemplate) as Record<string, unknown>;
    const representativeInputs: Record<string, unknown> = {
      scenario: "routine",
      purchaseType: "goods",
      requestTitle: "生产线备件采购",
      requesterName: "张三",
      departmentCode: "DPT-101",
      estimatedAmount: 200000,
    };
    for (const binding of validateStep?.bindings ?? []) {
      if (binding.source.kind !== "input" || binding.location !== "body") continue;
      let cursor = body;
      for (const segment of binding.path.slice(0, -1)) cursor = cursor[segment] as Record<string, unknown>;
      const last = binding.path.at(-1);
      if (last !== undefined) cursor[last] = representativeInputs[binding.source.inputName];
    }
    expect(ProcurementRequestSchema.safeParse(body).success).toBe(true);
  });
});
