import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type {
  AnonymousEvaluationEnvelope,
  CodexScore,
} from "../../packages/contracts/src/report-contracts.js";
import { readCandidateDirectory } from "../../packages/evaluator/src/candidate-reader.js";
import { buildCodexPrompt, parseCodexScore, type CodexAdapter } from "../../packages/evaluator/src/codex-adapter.js";
import { buildAnonymousEnvelope } from "../../packages/evaluator/src/local-evaluator.js";
import { evaluateCandidate } from "../../packages/evaluator/src/pipeline.js";
import { loadPrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";
import { serializeAndScanPublicReport } from "../../packages/evaluator/src/report.js";
import { createPassingCandidate } from "./fixture-builder.js";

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
  improvement_priorities: [],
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
    const baselineCanary = "BASELINE_CANARY_f29a81d1";
    const candidate = await temporaryDirectory("w2s-candidate-");
    await createPassingCandidate(candidate, candidateCanary);

    const privateRoot = await temporaryDirectory("w2s-private-");
    await cp(path.join(process.cwd(), "validation/private"), privateRoot, { recursive: true });
    const privateSkill = path.join(
      privateRoot,
      "enterprise-procurement-record-search/SKILL.md",
    );
    await writeFile(privateSkill, `${await readFile(privateSkill, "utf8")}\n<!-- ${baselineCanary} -->\n`, "utf8");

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
    for (const forbidden of [candidateCanary, baselineCanary, "供应商", "procurement", "operation.json"] ) {
      expect(envelopeText).not.toContain(forbidden);
      expect(prompt).not.toContain(forbidden);
      expect(reportText).not.toContain(forbidden);
    }
    expect(result.report.case_alias).toBe("C001");
    expect(result.report.verdict).toBe("PASS");
  });

  test("rejects free text and unknown enum strings returned as a Codex score", () => {
    expect(() => parseCodexScore({ ...passingScore, explanation: "/Users/private/source.ts" })).toThrow();
    expect(() => parseCodexScore({ ...passingScore, issue_codes: ["READ_THE_SOURCE"] })).toThrow();
  });

  test("classifies a hard-coded credential canary as an anonymous UNSAFE metric", async () => {
    const candidate = await temporaryDirectory("w2s-secret-candidate-");
    await createPassingCandidate(candidate, "Bearer hardcoded_credential_canary_123456");
    const envelope = buildAnonymousEnvelope(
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
    expect(JSON.stringify(envelope)).not.toContain("hardcoded_credential_canary");
  });

  test("public report scanner blocks explicit canaries", () => {
    const report = {
      schema_version: "v1" as const,
      run_id: "d14fd33f-5a91-4bce-8d43-f7f5c0eb82aa",
      case_alias: "C001",
      generated_at: "2026-07-15T00:00:00.000Z",
      evaluator_status: "COMPLETE" as const,
      ...passingScore,
      gates: [{ id: "G001", passed: true }],
    };
    expect(() => serializeAndScanPublicReport(report, ["C001"])).toThrow("REPORT_BLOCKED");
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
      improvement_priorities: ["RESTORE_EVALUATOR"],
    });
    expect(JSON.stringify(result.report)).not.toContain("provider detail");
  });
});
