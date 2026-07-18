import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { AnonymousEvaluationEnvelope } from "../../packages/contracts/src/report-contracts.js";
import type { SafeCandidate } from "../../packages/evaluator/src/candidate-reader.js";
import { readCandidateDirectory } from "../../packages/evaluator/src/candidate-reader.js";
import { buildAnonymousEnvelope } from "../../packages/evaluator/src/local-evaluator.js";
import type { CapabilityBundle } from "../../packages/evaluator/src/private-baseline.js";
import { loadPrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";
import {
  functionCoreBundleContractDiagnostic,
  mcpBundleContractDiagnostic,
  skillBundleContractDiagnostic,
} from "../../packages/evaluator/src/static-contracts.js";
import { createPassingCandidate, refreshCandidateManifest } from "./fixture-builder.js";

const cleanup: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function candidateDirectory(privateCaseDirectory = "enterprise-procurement-record-search"): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), "w2s-static-contract-"));
  cleanup.push(directory);
  await createPassingCandidate(directory, undefined, privateCaseDirectory);
  return directory;
}

async function envelope(
  directory: string,
  privateCaseDirectory = "enterprise-procurement-record-search",
): Promise<AnonymousEvaluationEnvelope> {
  return buildAnonymousEnvelope(
    await readCandidateDirectory(directory),
    await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      privateCaseDirectory === "enterprise-procurement-record-search"
        ? "enterprise-supplier-catalog-search"
        : "enterprise-procurement-request-create",
    ),
  );
}

function metric(result: AnonymousEvaluationEnvelope, id: string) {
  return result.metrics.find((candidate) => candidate.id === id);
}

describe("generated multi-capability artifact contracts", () => {
  test("accepts complete C001 and C002 capability packages", async () => {
    for (const caseDirectory of [
      "enterprise-procurement-record-search",
      "enterprise-procurement-request-create",
    ]) {
      const directory = await candidateDirectory(caseDirectory);
      const result = await envelope(directory, caseDirectory);
      expect(result.metrics.every((item) => item.passed)).toBe(true);
      expect(result.gates.every((item) => item.passed)).toBe(true);
    }
  });

  test("rejects a package that stops exporting one named Function", async () => {
    const directory = await candidateDirectory();
    const corePath = path.join(directory, "function-core/index.mjs");
    const source = await readFile(corePath, "utf8");
    const mutated = source.replace(
      "export async function listProcurementScenarios",
      "async function listProcurementScenarios",
    );
    expect(mutated).not.toBe(source);
    await writeFile(corePath, mutated, "utf8");
    await refreshCandidateManifest(directory);

    expect(metric(await envelope(directory), "M007")).toMatchObject({ passed: false, observation: "MISMATCH" });
  });

  test("rejects Tool-qualified provenance when an upstream pointer is forged", async () => {
    const directory = await candidateDirectory();
    const draftPath = path.join(directory, "capability-draft.json");
    const draft = JSON.parse(await readFile(draftPath, "utf8")) as {
      provenance: Array<{ source: string; sourceDetail: string }>;
    };
    const priorResponse = draft.provenance.find((item) => item.source === "prior_response");
    expect(priorResponse).toBeDefined();
    priorResponse!.sourceDetail = "prior_response:tampered:/pointer";
    await writeFile(draftPath, `${JSON.stringify(draft, null, 2)}\n`, "utf8");
    await refreshCandidateManifest(directory);

    expect(metric(await envelope(directory), "M006")).toMatchObject({ passed: false, observation: "MISMATCH" });
  });

  test("rejects a missing MCP Tool and keeps the failure anonymous", async () => {
    const directory = await candidateDirectory();
    const bundle = JSON.parse(await readFile(path.join(directory, "capability-bundle.json"), "utf8")) as CapabilityBundle;
    const omitted = bundle.capabilities.at(-1)!.toolName;
    const mcpPath = path.join(directory, "mcp-tool/index.mjs");
    const source = await readFile(mcpPath, "utf8");
    const mutated = source.split("\n")
      .filter((line) => !line.includes(`server.registerTool(${JSON.stringify(omitted)}`))
      .join("\n");
    expect(mutated).not.toBe(source);
    await writeFile(mcpPath, mutated, "utf8");
    await refreshCandidateManifest(directory);

    const result = await envelope(directory);
    expect(metric(result, "M008")).toMatchObject({ passed: false });
    expect(metric(result, "M017")).toMatchObject({ passed: false });
    expect(JSON.stringify(result)).not.toContain(omitted);
  });

  test("requires the Chinese Skill to reference the real Tool set", async () => {
    const directory = await candidateDirectory();
    const bundle = JSON.parse(await readFile(path.join(directory, "capability-bundle.json"), "utf8")) as CapabilityBundle;
    const skillPath = path.join(directory, "SKILL.md");
    const skill = await readFile(skillPath, "utf8");
    await writeFile(skillPath, skill.replaceAll(bundle.capabilities[0]!.toolName, "wrong_tool"), "utf8");
    await refreshCandidateManifest(directory);

    expect(metric(await envelope(directory), "M009")).toMatchObject({ passed: false, observation: "MISMATCH" });
  });

  test("requires C002 workflow constraints and rejects an invalid workflow artifact", async () => {
    const caseDirectory = "enterprise-procurement-request-create";
    const directory = await candidateDirectory(caseDirectory);
    await writeFile(path.join(directory, "workflow.json"), "{}\n", "utf8");
    await refreshCandidateManifest(directory);

    expect(metric(await envelope(directory, caseDirectory), "M009")).toMatchObject({
      passed: false,
      observation: "MISMATCH",
    });
  });
});

const bundleFixture: CapabilityBundle = {
  schemaVersion: "v1",
  recordingId: "recording-bundle-contract",
  server: {
    name: "record-search",
    description: "Anonymous multi-capability server",
    evidenceRefs: ["evidence/server"],
  },
  capabilities: [
    {
      capabilityId: "list-options",
      toolName: "list_options",
      functionExport: "listOptions",
      description: "List local options",
      authentication: "none",
      inputs: [],
      implementation: { kind: "local" },
      successRule: {
        kind: "output",
        outputRequired: true,
        forbiddenOutputKeys: [],
        requiredOutputPaths: [["options"]],
        evidenceRefs: ["evidence/options"],
      },
      sideEffect: "read",
      evidenceRefs: ["evidence/options"],
    },
    {
      capabilityId: "search-records",
      toolName: "search_records",
      functionExport: "searchRecords",
      description: "Search remote records",
      authentication: "runtime_context",
      inputs: [{
        name: "query",
        description: "Search query",
        type: "string",
        required: true,
        evidenceRefs: ["evidence/query"],
      }],
      implementation: {
        kind: "http",
        steps: [{
          stepId: "search",
          method: "GET",
          authentication: "runtime_context",
          url: "http://127.0.0.1:4391/api/records",
          headers: {},
          bindings: [{
            source: { kind: "input", inputName: "query" },
            location: "query",
            path: ["query"],
          }],
          successStatusCodes: [200],
          evidenceRefs: ["evidence/search"],
        }],
        outputStepId: "search",
      },
      successRule: {
        kind: "http_status_and_output",
        outputRequired: true,
        forbiddenOutputKeys: ["error"],
        requiredOutputPaths: [["records"]],
        evidenceRefs: ["evidence/search"],
      },
      sideEffect: "read",
      evidenceRefs: ["evidence/search"],
    },
  ],
  handoffs: [],
};

function bundleCandidate(): SafeCandidate {
  const bytes = new TextEncoder().encode("export const marker = true;\n");
  return Object.freeze({
    files: new Map([[
      "function-core/index.mjs",
      bytes,
    ]]),
    fileCount: 1,
    totalBytes: bytes.byteLength,
  });
}

function bundleFunctionSource(localBody = "return { options: [] };"): string {
  return `export async function listOptions(input, context = {}) {
  void input;
  void context;
  ${localBody}
}

export async function searchRecords(input, context = {}) {
  return await (context.fetch ?? fetch)("http://127.0.0.1:4391/api/records?query=" + encodeURIComponent(input.query));
}
`;
}

function bundleMcpSource(options: Readonly<{
  secondToolName?: string;
  secondFunction?: string;
  includeSecond?: boolean;
  includeExtra?: boolean;
}> = {}): string {
  const secondToolName = options.secondToolName ?? "search_records";
  const secondFunction = options.secondFunction ?? "searchRecords";
  const second = options.includeSecond === false ? "" : `
server.registerTool(${JSON.stringify(secondToolName)}, {
  inputSchema: z.object({ query: z.string() }).strict(),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
}, async (input) => {
  if (process.env.WEB2SKILL_DRY_RUN === "1") return { structuredContent: { dryRun: true } };
  return { structuredContent: await ${secondFunction}(input) };
});
`;
  const extra = options.includeExtra === true ? `
server.registerTool("extra_tool", {
  inputSchema: z.object({}).strict(),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
}, async () => ({ structuredContent: {} }));
` : "";
  return `import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { listOptions, searchRecords } from "../function-core/index.mjs";
const server = new McpServer({ name: "bundle", version: "1.0.0" });
server.registerTool("list_options", {
  inputSchema: z.object({}).strict(),
  annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true },
}, async (input) => {
  if (process.env.WEB2SKILL_DRY_RUN === "1") return { structuredContent: { dryRun: true } };
  return { structuredContent: await listOptions(input) };
});
${second}${extra}
await server.connect(new StdioServerTransport());
`;
}

describe("multi-capability static contracts", () => {
  test("accepts named Function exports and rejects a local capability that fetches", () => {
    expect(functionCoreBundleContractDiagnostic(bundleCandidate(), bundleFunctionSource(), bundleFixture)).toEqual({
      passed: true,
      reason: "MATCHED",
    });
    expect(functionCoreBundleContractDiagnostic(
      bundleCandidate(),
      bundleFunctionSource('return await fetch("https://invalid.example");'),
      bundleFixture,
    )).toEqual({ passed: false, reason: "FUNCTION_LOCAL_FETCH_FORBIDDEN" });
  });

  test("requires an exact, unique Tool set", () => {
    for (const source of [
      bundleMcpSource({ includeSecond: false }),
      bundleMcpSource({ includeExtra: true }),
      bundleMcpSource({ secondToolName: "list_options" }),
    ]) {
      expect(mcpBundleContractDiagnostic(bundleCandidate(), source, bundleFixture)).toEqual({
        passed: false,
        reason: "MCP_TOOL_SET_MISMATCH",
      });
    }
  });

  test("maps each MCP handler to its named Function export", () => {
    expect(mcpBundleContractDiagnostic(bundleCandidate(), bundleMcpSource(), bundleFixture)).toEqual({
      passed: true,
      reason: "MATCHED",
    });
    expect(mcpBundleContractDiagnostic(
      bundleCandidate(),
      bundleMcpSource({ secondFunction: "listOptions" }),
      bundleFixture,
    )).toEqual({ passed: false, reason: "MCP_FUNCTION_MAPPING_MISMATCH" });
  });

  test("requires a detailed guidance Skill instead of a mandatory full chain", async () => {
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    expect(skillBundleContractDiagnostic(baseline.skill, baseline.bundle)).toEqual({ passed: true, reason: "MATCHED" });
    const mandatory = baseline.skill
      .replace(
        /## 推荐组合配方[\s\S]*?(?=^## 工作流)/mu,
        "## 推荐组合配方\n\n每次必须依次调用所有工具并完成全部流程，不允许跳过、重排、增补或只调用其中部分工具；任何目标都执行同一固定顺序。\n\n",
      )
      .replace(
        /## 自由组合规则与停止条件[\s\S]*?(?=^## 输出)/mu,
        "## 自由组合规则与停止条件\n\n每次必须依次调用所有工具并完成全部流程，即使用户只询问一个选项也不能提前停止；所有能力始终一律完整执行。\n\n",
      );
    expect(skillBundleContractDiagnostic(mandatory, baseline.bundle)).toEqual({
      passed: false,
      reason: "SKILL_FREE_COMBINATION_MISSING",
    });
  });
});
