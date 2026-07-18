import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { verifyPrivateBaselineRuntime } from "../../packages/evaluator/src/local-evaluator.js";
import { loadPrivateBaseline, type PrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";

const cleanup: string[] = [];

afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function copiedPrivateRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "w2s-private-doc-gate-"));
  cleanup.push(root);
  await cp(path.join(process.cwd(), "validation/private"), root, { recursive: true });
  return root;
}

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
    expect(baseline.pageDocumentation).toContain(`\`${capability.toolName}\``);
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
    expect(baseline.pageContext).toMatchObject({ route: "/table", language: "zh-CN" });
    expect(baseline.assertions.metrics.filter((metric) => metric.check === "PAGE_CONTEXT")).toHaveLength(1);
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
    expect(baseline.pageContext).toMatchObject({ route: "/form", language: "zh-CN" });
    expectCapabilityMappings(baseline);
  });

  test("keeps the existing runtime verification entrypoint usable during evaluator migration", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    await expect(verifyPrivateBaselineRuntime(baseline)).resolves.toBeUndefined();
  });

  test.each([
    ["standard outputSchema guidance", (text: string) => text.replaceAll("outputSchema", "removed-output-contract")],
    ["one Tool section", (text: string) => text.replace(
      /^##[^\n]*`list_procurement_scenarios`[^\n]*\n[\s\S]*?(?=^##\s)/mu,
      "",
    )],
  ])("rejects an MCP manual missing %s", async (_label, mutate) => {
    const copiedRoot = await copiedPrivateRoot();
    const caseRoot = path.join(copiedRoot, "enterprise-procurement-record-search");
    const manualPath = path.join(caseRoot, "MCP.zh-CN.md");
    const original = await readFile(manualPath, "utf8");
    const mutated = mutate(original);
    expect(mutated).not.toBe(original);
    await writeFile(manualPath, mutated, "utf8");

    await expect(loadPrivateBaseline(copiedRoot, "enterprise-supplier-catalog-search")).rejects.toThrow(
      "INVALID_BASELINE",
    );
  });

  test("rejects a private baseline without PAGE.md", async () => {
    const copiedRoot = await copiedPrivateRoot();
    await rm(path.join(copiedRoot, "enterprise-procurement-record-search/PAGE.md"));

    await expect(loadPrivateBaseline(copiedRoot, "enterprise-supplier-catalog-search")).rejects.toThrow(
      "INVALID_BASELINE",
    );
  });

  test("rejects a brief private PAGE.md even with valid frontmatter", async () => {
    const copiedRoot = await copiedPrivateRoot();
    await writeFile(
      path.join(copiedRoot, "enterprise-procurement-record-search/PAGE.md"),
      `---\nname: supplier-catalog\ntitle: 企业供应商目录页面说明\ndescription: 本文说明企业供应商目录页面的业务目标、页面区域、动态依赖、可用能力和 Agent 使用边界。\nroute: /table\nlanguage: zh-CN\n---\n# 企业供应商目录\n\n内容过于简略。\n`,
      "utf8",
    );

    await expect(loadPrivateBaseline(copiedRoot, "enterprise-supplier-catalog-search")).rejects.toThrow(
      "INVALID_BASELINE",
    );
  });

  test("rejects a PAGE metric that is renamed, non-gating, or not referenced by a gate", async () => {
    for (const mutation of ["renamed", "non-gating", "unreferenced"] as const) {
      const copiedRoot = await copiedPrivateRoot();
      const assertionsPath = path.join(copiedRoot, "enterprise-procurement-record-search/assertions.json");
      const assertions = JSON.parse(await readFile(assertionsPath, "utf8")) as {
        metrics: Array<{ id: string; check: string; gate: boolean }>;
        gates: Array<{ metricIds: string[] }>;
      };
      const pageMetric = assertions.metrics.find((metric) => metric.check === "PAGE_CONTEXT")!;
      if (mutation === "renamed") pageMetric.id = "M099";
      if (mutation === "non-gating") pageMetric.gate = false;
      if (mutation === "unreferenced") {
        for (const gate of assertions.gates) gate.metricIds = gate.metricIds.filter((id) => id !== pageMetric.id);
      }
      await writeFile(assertionsPath, `${JSON.stringify(assertions, null, 2)}\n`, "utf8");
      await expect(loadPrivateBaseline(copiedRoot, "enterprise-supplier-catalog-search")).rejects.toThrow(
        "INVALID_BASELINE",
      );
    }
  });
});
