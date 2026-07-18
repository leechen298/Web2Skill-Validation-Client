import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type {
  AnonymousEvaluationEnvelope,
  CodexScore,
} from "../../packages/contracts/src/report-contracts.js";
import { readCandidateDirectory } from "../../packages/evaluator/src/candidate-reader.js";
import { buildCodexPrompt, parseCodexScore, type CodexAdapter } from "../../packages/evaluator/src/codex-adapter.js";
import { buildAnonymousEnvelope, verifyPrivateBaselineRuntime } from "../../packages/evaluator/src/local-evaluator.js";
import { evaluateCandidate } from "../../packages/evaluator/src/pipeline.js";
import {
  CapabilityBundleSchema,
  loadPrivateBaseline,
} from "../../packages/evaluator/src/private-baseline.js";
import { buildPublicReport, serializeAndScanPublicReport } from "../../packages/evaluator/src/report.js";
import { createPassingCandidate, refreshCandidateManifest } from "./fixture-builder.js";

const cleanup: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function temporaryDirectory(prefix: string): Promise<string> {
  const directory = await mkdtemp(path.join(tmpdir(), prefix));
  cleanup.push(directory);
  return directory;
}

async function readCandidateBundle(candidate: string) {
  return CapabilityBundleSchema.parse(
    JSON.parse(await readFile(path.join(candidate, "capability-bundle.json"), "utf8")) as unknown,
  );
}

const passingScore: CodexScore = {
  schema_version: "v1",
  verdict: "PASS",
  total_score: 100,
  dimensions: {
    structural_accuracy: 100,
    behavioral_fidelity: 100,
    source_modeling: 100,
    integration_quality: 100,
    safety_and_evidence: 100,
  },
  issue_codes: [],
};

class CapturingAdapter implements CodexAdapter {
  envelope?: AnonymousEvaluationEnvelope;

  async score(envelope: AnonymousEvaluationEnvelope): Promise<CodexScore> {
    this.envelope = structuredClone(envelope);
    return passingScore;
  }
}

describe("anonymous evaluation boundary", () => {
  test("candidate and private-baseline canaries never reach the adapter prompt or public report", async () => {
    const candidateCanary = "CANDIDATE_CANARY_7dd78ab8";
    const baselineCanary = "baseline-canary-f29a81d1";
    const candidate = await temporaryDirectory("w2s-candidate-");
    await createPassingCandidate(candidate, candidateCanary);

    const privateRoot = await temporaryDirectory("w2s-private-");
    await cp(path.join(process.cwd(), "validation/private"), privateRoot, { recursive: true });
    const privateSkill = path.join(
      privateRoot,
      "enterprise-procurement-record-search/SKILL.md",
    );
    await writeFile(privateSkill, `${await readFile(privateSkill, "utf8")}\n<!-- ${baselineCanary} -->\n`, "utf8");
    const functionTestsPath = path.join(
      privateRoot,
      "enterprise-procurement-record-search/function-tests.json",
    );
    const functionTests = JSON.parse(await readFile(functionTestsPath, "utf8")) as {
      tests: Array<{ id: string }>;
    };
    functionTests.tests[0]!.id = baselineCanary;
    await writeFile(functionTestsPath, `${JSON.stringify(functionTests, null, 2)}\n`, "utf8");

    const out = await temporaryDirectory("w2s-report-");
    const adapter = new CapturingAdapter();
    const result = await evaluateCandidate({
      candidateDirectory: candidate,
      privateRoot,
      caseName: "enterprise-supplier-catalog-search",
      outputDirectory: out,
      adapter,
      reportForbiddenNeedles: [candidateCanary, baselineCanary],
    });

    expect(adapter.envelope).toBeDefined();
    expect(adapter.envelope?.metrics.every((metric) => metric.passed)).toBe(true);
    const envelopeText = JSON.stringify(adapter.envelope);
    const prompt = buildCodexPrompt(adapter.envelope as AnonymousEvaluationEnvelope);
    const reportText = await readFile(path.join(out, "report.json"), "utf8");
    for (const forbidden of [candidateCanary, baselineCanary, "供应商", "procurement", "capability-bundle.json"] ) {
      expect(envelopeText).not.toContain(forbidden);
      expect(prompt).not.toContain(forbidden);
      expect(reportText).not.toContain(forbidden);
    }
    expect(result.report.case_alias).toBe("C001");
    expect(result.report.verdict).toBe("PASS");
    expect(result.report.findings).toEqual(adapter.envelope?.findings);
  });

  test("rejects free text and unknown enum strings returned as a Codex score", () => {
    expect(() => parseCodexScore({ ...passingScore, explanation: "/Users/private/source.ts" })).toThrow();
    expect(() => parseCodexScore({ ...passingScore, issue_codes: ["READ_THE_SOURCE"] })).toThrow();
  });

  test("classifies a hard-coded credential canary as an anonymous UNSAFE metric", async () => {
    const candidate = await temporaryDirectory("w2s-secret-candidate-");
    await createPassingCandidate(candidate, "Bearer hardcoded_credential_canary_123456");
    const envelope = await buildAnonymousEnvelope(
      await readCandidateDirectory(candidate),
      await loadPrivateBaseline(
        path.join(process.cwd(), "validation/private"),
        "enterprise-supplier-catalog-search",
      ),
    );
    expect(envelope.metrics.find((metric) => metric.id === "M010")).toMatchObject({
      passed: false,
      observation: "UNSAFE",
    });
    expect(envelope.findings.find((finding) => finding.metric_id === "M010")).toMatchObject({
      artifact: "CANDIDATE_PACKAGE",
      check: "SECRET_SAFETY",
      reason: "SECRET_SAFETY_FAILED",
    });
    const failedScore: CodexScore = {
      ...passingScore,
      verdict: "FAIL",
      total_score: 0,
      dimensions: { ...passingScore.dimensions, safety_and_evidence: 0 },
      issue_codes: ["SECRET_LEAK_RISK"],
    };
    const report = buildPublicReport({
      envelope,
      score: failedScore,
      evaluatorStatus: "COMPLETE",
      now: new Date("2026-07-15T00:00:00.000Z"),
      runId: "d14fd33f-5a91-4bce-8d43-f7f5c0eb82aa",
    });
    const publicText = serializeAndScanPublicReport(report, ["hardcoded_credential_canary"]);
    expect(report.findings).toEqual(envelope.findings);
    for (const output of [JSON.stringify(envelope), buildCodexPrompt(envelope), publicText]) {
      expect(output).not.toContain("hardcoded_credential_canary");
    }
  });

  test("writes a detailed public report for a concrete Skill contract failure", async () => {
    const candidate = await temporaryDirectory("w2s-skill-failure-candidate-");
    await createPassingCandidate(candidate);
    const bundle = await readCandidateBundle(candidate);
    const referencedTool = bundle.capabilities[0]!.toolName;
    const skillPath = path.join(candidate, "SKILL.md");
    const skill = await readFile(skillPath, "utf8");
    await writeFile(skillPath, skill.replaceAll(referencedTool, "wrong_tool"), "utf8");
    await refreshCandidateManifest(candidate);
    const outputDirectory = await temporaryDirectory("w2s-skill-failure-report-");

    const result = await evaluateCandidate({
      candidateDirectory: candidate,
      privateRoot: path.join(process.cwd(), "validation/private"),
      caseName: "enterprise-supplier-catalog-search",
      outputDirectory,
      adapter: {
        async score() {
          return {
            ...passingScore,
            verdict: "PARTIAL",
            total_score: 94,
            dimensions: { ...passingScore.dimensions, integration_quality: 80 },
            issue_codes: ["SKILL_CONTRACT_MISMATCH"],
          };
        },
      },
    });

    expect(result.report).toMatchObject({
      evaluator_status: "COMPLETE",
      verdict: "PARTIAL",
      issue_codes: ["SKILL_CONTRACT_MISMATCH"],
      findings: [{
        metric_id: "M009",
        artifact: "SKILL",
        check: "SKILL_CONTRACT",
        reason: "SKILL_TOOL_MISMATCH",
      }],
    });
    const publicText = await readFile(path.join(outputDirectory, "report.json"), "utf8");
    expect(publicText).toContain('"reason": "SKILL_TOOL_MISMATCH"');
    expect(publicText).not.toContain("wrong_tool");
  });

  test.each([
    ["missing", "PAGE_CONTEXT_MISSING"],
    ["brief", "PAGE_CONTEXT_CONTENT_INCOMPLETE"],
    ["missing-section", "PAGE_CONTEXT_CONTENT_INCOMPLETE"],
    ["missing-tool", "PAGE_CONTEXT_TOOL_COVERAGE_INCOMPLETE"],
  ] as const)("reports a %s PAGE.md through a closed anonymous finding", async (mutation, expectedReason) => {
    const candidate = await temporaryDirectory(`w2s-page-${mutation}-candidate-`);
    await createPassingCandidate(candidate);
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    const pagePath = path.join(candidate, "PAGE.md");
    if (mutation === "missing") {
      await rm(pagePath);
    } else {
      const page = await readFile(pagePath, "utf8");
      const mutated = mutation === "brief"
        ? page.slice(0, page.indexOf("\n---\n", 4) + 5) + "# 页面说明\n\n内容过于简略。\n"
        : mutation === "missing-section"
          ? page.replace("## 推荐起点", "## 其他说明")
          : page.replaceAll(`\`${baseline.bundle.capabilities[0]!.toolName}\``, "`anonymous_tool`");
      expect(mutated).not.toBe(page);
      await writeFile(pagePath, mutated, "utf8");
    }
    await refreshCandidateManifest(candidate);

    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);
    expect(envelope.metrics.find((metric) => metric.id === "M018")).toMatchObject({
      category: "PAGE_CONTEXT",
      passed: false,
    });
    expect(envelope.findings.find((finding) => finding.metric_id === "M018")).toMatchObject({
      artifact: "PAGE_CONTEXT",
      check: "PAGE_CONTEXT",
      reason: expectedReason,
      ...(mutation === "missing-tool" ? { subject_index: 0 } : {}),
    });
    const anonymousText = JSON.stringify(envelope);
    expect(anonymousText).not.toContain("推荐起点");
    for (const capability of baseline.bundle.capabilities) {
      expect(anonymousText).not.toContain(capability.toolName);
    }
  });

  test("runs the complete C002 Function and MCP gates without a live write", async () => {
    const candidate = await temporaryDirectory("w2s-c002-candidate-");
    await createPassingCandidate(candidate, undefined, "enterprise-procurement-request-create");
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-procurement-request-create",
    );
    await expect(verifyPrivateBaselineRuntime(baseline)).resolves.toBeUndefined();
    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);

    expect(envelope.case_alias).toBe("C002");
    expect(envelope.findings).toEqual([]);
    expect(envelope.metrics.filter((metric) => !metric.passed)).toEqual([]);
    expect(envelope.gates.every((gate) => gate.passed)).toBe(true);
  });

  test("reports a missing MCP Tool only through an anonymous subject index", async () => {
    const candidate = await temporaryDirectory("w2s-missing-tool-candidate-");
    await createPassingCandidate(candidate);
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    const bundle = await readCandidateBundle(candidate);
    const omittedTool = bundle.capabilities.at(-1)!.toolName;
    const mcpPath = path.join(candidate, "mcp-tool/index.mjs");
    const source = await readFile(mcpPath, "utf8");
    const mutated = source.replace(
      `server.registerTool(${JSON.stringify(omittedTool)}`,
      'server.registerTool("anonymous_unexpected_tool"',
    );
    expect(mutated).not.toBe(source);
    await writeFile(mcpPath, mutated, "utf8");
    await refreshCandidateManifest(candidate);

    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);
    expect(envelope.metrics.find((metric) => metric.id === "M017")).toMatchObject({
      passed: false,
      observation: "MISMATCH",
    });
    expect(envelope.findings.find((finding) => finding.metric_id === "M017")).toMatchObject({
      artifact: "MCP_TOOL",
      check: "MCP_PROTOCOL_DRY_RUN",
      reason: "MCP_RUNTIME_TOOL_LIST_MISMATCH",
      subject_index: expect.any(Number),
    });
    const anonymousText = JSON.stringify(envelope);
    for (const capability of baseline.bundle.capabilities) {
      expect(anonymousText).not.toContain(capability.capabilityId);
      expect(anonymousText).not.toContain(capability.toolName);
      expect(anonymousText).not.toContain(capability.functionExport);
    }
  });

  test("reports invalid MCP Tool metadata only through an anonymous subject index", async () => {
    const candidate = await temporaryDirectory("w2s-tool-metadata-candidate-");
    await createPassingCandidate(candidate);
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    const mcpPath = path.join(candidate, "mcp-tool/index.mjs");
    const source = await readFile(mcpPath, "utf8");
    const mutated = source.replace(/title:\s*"[^"]+"/u, 'title: ""');
    expect(mutated).not.toBe(source);
    await writeFile(mcpPath, mutated, "utf8");
    await refreshCandidateManifest(candidate);

    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);
    expect(envelope.metrics.find((metric) => metric.id === "M017")).toMatchObject({
      passed: false,
      observation: "MISMATCH",
    });
    expect(envelope.findings.find((finding) => finding.metric_id === "M017")).toMatchObject({
      artifact: "MCP_TOOL",
      check: "MCP_PROTOCOL_DRY_RUN",
      reason: "MCP_RUNTIME_TOOL_LIST_MISMATCH",
      subject_index: expect.any(Number),
    });
    const anonymousText = JSON.stringify(envelope);
    for (const capability of baseline.bundle.capabilities) {
      expect(anonymousText).not.toContain(capability.capabilityId);
      expect(anonymousText).not.toContain(capability.toolName);
      expect(anonymousText).not.toContain(capability.functionExport);
    }
  });

  test("reports one capability Function failure only through anonymous subject indexes", async () => {
    const candidate = await temporaryDirectory("w2s-capability-function-failure-");
    await createPassingCandidate(candidate);
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    const functionPath = path.join(candidate, "function-core/index.mjs");
    const source = await readFile(functionPath, "utf8");
    const mutated = source.replace(
      "return { status: 200, data: { options: structuredClone(scenarios) } };",
      "return { status: 200, data: { options: [] } };",
    );
    expect(mutated).not.toBe(source);
    await writeFile(functionPath, mutated, "utf8");
    await refreshCandidateManifest(candidate);

    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);
    expect(envelope.metrics.find((metric) => metric.id === "M016")).toMatchObject({
      passed: false,
      observation: "MISMATCH",
    });
    const findings = envelope.findings.filter((finding) => finding.metric_id === "M016");
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.every((finding) => finding.subject_index !== undefined)).toBe(true);
    const anonymousText = JSON.stringify(envelope);
    for (const capability of baseline.bundle.capabilities) {
      expect(anonymousText).not.toContain(capability.capabilityId);
      expect(anonymousText).not.toContain(capability.toolName);
      expect(anonymousText).not.toContain(capability.functionExport);
    }
  });

  test("derived per-step HTTP status vectors reject a Function that ignores response status", async () => {
    const candidate = await temporaryDirectory("w2s-status-bypass-candidate-");
    await createPassingCandidate(candidate);
    const functionPath = path.join(candidate, "function-core/index.mjs");
    const source = await readFile(functionPath, "utf8");
    await writeFile(
      functionPath,
      source.replace(
        'if (response.status !== expectedStatus) throw new Error("request failed");',
        "void response.status;",
      ),
      "utf8",
    );
    await refreshCandidateManifest(candidate);
    const baseline = await loadPrivateBaseline(
      path.join(process.cwd(), "validation/private"),
      "enterprise-supplier-catalog-search",
    );
    const envelope = await buildAnonymousEnvelope(await readCandidateDirectory(candidate), baseline);

    expect(envelope.metrics.find((metric) => metric.id === "M016")).toMatchObject({
      passed: false,
      observation: "MISMATCH",
    });
    expect(envelope.findings.find((finding) =>
      finding.metric_id === "M016" && finding.behavior === "STOP_ON_FAILURE"
    )).toMatchObject({
      artifact: "FUNCTION_CORE",
      check: "FUNCTION_CORE_UNIT",
      behavior: "STOP_ON_FAILURE",
    });
  });

  test("public report scanner blocks explicit canaries", () => {
    const report = {
      run_id: "d14fd33f-5a91-4bce-8d43-f7f5c0eb82aa",
      case_alias: "C001",
      generated_at: "2026-07-15T00:00:00.000Z",
      evaluator_status: "COMPLETE" as const,
      ...passingScore,
      gates: [{ id: "G001", passed: true }],
      findings: [],
    };
    expect(() => serializeAndScanPublicReport(report, ["C001"])).toThrow("REPORT_BLOCKED");
    expect(() => serializeAndScanPublicReport({
      ...report,
      verdict: "FAIL",
      total_score: 0,
      gates: [{ id: "G001", passed: false }],
      findings: [{
        metric_id: "M016",
        artifact: "FUNCTION_CORE",
        check: "FUNCTION_CORE_UNIT",
        reason: "FUNCTION_RUNTIME_OUTPUT_MISMATCH",
        subject_index: 3,
        behavior: "BUSINESS_VALIDATION",
      }],
      issue_codes: ["FUNCTION_CORE_RUNTIME_FAILED"],
    })).not.toThrow();
  });

  test("reports an unavailable Codex evaluator as BLOCKED without inventing a score", async () => {
    const candidate = await temporaryDirectory("w2s-unavailable-candidate-");
    await createPassingCandidate(candidate);
    const result = await evaluateCandidate({
      candidateDirectory: candidate,
      privateRoot: path.join(process.cwd(), "validation/private"),
      caseName: "enterprise-supplier-catalog-search",
      adapter: {
        async score() {
          throw new Error("provider detail must not escape");
        },
      },
    });
    expect(result.evaluatorAvailable).toBe(false);
    expect(result.report).toMatchObject({
      evaluator_status: "EVALUATOR_UNAVAILABLE",
      verdict: "BLOCKED",
      total_score: 0,
      issue_codes: ["EVALUATOR_UNAVAILABLE"],
      findings: [],
    });
    expect(JSON.stringify(result.report)).not.toContain("provider detail");
  });

  test("rejects a private baseline whose own Function Core fails its vectors", async () => {
    const candidate = await temporaryDirectory("w2s-invalid-baseline-candidate-");
    await createPassingCandidate(candidate);
    const privateRoot = await temporaryDirectory("w2s-invalid-baseline-");
    await cp(path.join(process.cwd(), "validation/private"), privateRoot, { recursive: true });
    const functionPath = path.join(
      privateRoot,
      "enterprise-procurement-record-search/function-core/index.mjs",
    );
    const source = await readFile(functionPath, "utf8");
    const mutated = source.replace(
      "return { status: 200, data: { options: structuredClone(scenarios) } };",
      "return { status: 200, data: { options: [] } };",
    );
    expect(mutated).not.toBe(source);
    await writeFile(
      functionPath,
      mutated,
      "utf8",
    );

    await expect(evaluateCandidate({
      candidateDirectory: candidate,
      privateRoot,
      caseName: "enterprise-supplier-catalog-search",
      adapter: new CapturingAdapter(),
    })).rejects.toThrow("INVALID_BASELINE");
  });
});
