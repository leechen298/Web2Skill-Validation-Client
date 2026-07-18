import path from "node:path";
import { describe, expect, test } from "vitest";
import { verifyPrivateBaselineRuntime } from "../../packages/evaluator/src/local-evaluator.js";
import { loadPrivateBaseline, type PrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";

function expectCapabilityMappings(baseline: PrivateBaseline): void {
  expect(new Set(baseline.bundle.capabilities.map((capability) => capability.capabilityId)).size).toBe(
    baseline.bundle.capabilities.length,
  );
  expect(new Set(baseline.bundle.capabilities.map((capability) => capability.toolName)).size).toBe(
    baseline.bundle.capabilities.length,
  );
  expect(new Set(baseline.bundle.capabilities.map((capability) => capability.functionExport)).size).toBe(
    baseline.bundle.capabilities.length,
  );
  expect(baseline.mcpConfig.tools).toEqual(baseline.bundle.capabilities.map((capability) => expect.objectContaining({
    capabilityId: capability.capabilityId,
    toolName: capability.toolName,
    functionExport: capability.functionExport,
  })));
  for (const capability of baseline.bundle.capabilities) {
    expect(baseline.functionCore).toContain(`function ${capability.functionExport}`);
    expect(baseline.mcpDocumentation).toContain(capability.toolName);
    expect(baseline.skill).toContain(capability.toolName);
    expect(baseline.functionTests.tests.some((vector) =>
      vector.capabilityId === capability.capabilityId && vector.expected.kind === "return"
    )).toBe(true);
  }
}

describe("private reference capability bundles", () => {
  const privateRoot = path.join(process.cwd(), "validation/private");

  test("registers C001 as one server with eight independently testable read capabilities", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    expect(baseline.caseDefinition.alias).toBe("C001");
    expect(baseline.bundle.schemaVersion).toBe("v1");
    expect(baseline.bundle.capabilities).toHaveLength(8);
    expect(baseline.bundle.capabilities.map((capability) => capability.capabilityId)).toEqual([
      "t01", "t02", "t03", "t04", "t05", "t06", "t07", "t08",
    ]);
    expect(baseline.bundle.capabilities.every((capability) => capability.sideEffect === "read")).toBe(true);
    expect(baseline.bundle.capabilities.filter((capability) => capability.implementation.kind === "local")).toHaveLength(2);
    expect(baseline.bundle.capabilities.filter((capability) => capability.implementation.kind === "http")).toHaveLength(6);
    expect(baseline.bundle.capabilities.filter((capability) => capability.implementation.kind === "local").every(
      (capability) => baseline.functionTests.tests.filter((vector) => vector.capabilityId === capability.capabilityId).every(
        (vector) => vector.responses.length === 0,
      ),
    )).toBe(true);
    expect(baseline.workflow).toBeUndefined();
    expectCapabilityMappings(baseline);
  });

  test("registers C002 as nine capabilities plus an optional constrained workflow", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-procurement-request-create");
    expect(baseline.caseDefinition.alias).toBe("C002");
    expect(baseline.bundle.capabilities).toHaveLength(9);
    expect(baseline.bundle.capabilities.map((capability) => capability.capabilityId)).toEqual([
      "f01", "f02", "f03", "f04", "f05", "f06", "f07", "f08", "f09",
    ]);
    expect(baseline.bundle.capabilities.filter((capability) => capability.implementation.kind === "local")).toHaveLength(2);
    expect(baseline.bundle.capabilities.find((capability) => capability.toolName === "upload_procurement_attachment")).toBeDefined();
    expect(baseline.bundle.capabilities.find((capability) => capability.toolName === "validate_procurement_request")?.inputs).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "request", type: "object" })]),
    );
    expect(baseline.bundle.capabilities.find((capability) => capability.toolName === "create_procurement_request")?.inputs).toEqual(
      expect.arrayContaining([expect.objectContaining({ name: "request", type: "object" })]),
    );
    expect(baseline.mcpConfig.tools.find((tool) => tool.toolName === "upload_procurement_attachment")?.attachmentCount).toBe(1);
    expect(baseline.workflow).toBeDefined();
    expectCapabilityMappings(baseline);
  });

  test("keeps the existing runtime verification entrypoint usable during evaluator migration", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    await expect(verifyPrivateBaselineRuntime(baseline)).resolves.toBeUndefined();
  });
});
