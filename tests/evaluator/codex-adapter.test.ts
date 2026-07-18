import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { AnonymousEvaluationEnvelope, CodexScore } from "../../packages/contracts/src/report-contracts.js";
import { buildCodexPrompt, LocalCodexAdapter, parseCodexScore } from "../../packages/evaluator/src/codex-adapter.js";

const cleanup: string[] = [];

afterEach(async () => {
  const { rm } = await import("node:fs/promises");
  await Promise.all(cleanup.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

describe("local Codex process adapter", () => {
  test("uses the locked-down exec flags, an empty cwd, and a minimal environment", async () => {
    const root = await mkdtemp(path.join(tmpdir(), "w2s-fake-codex-"));
    cleanup.push(root);
    const executable = path.join(root, "fake-codex.mjs");
    await writeFile(
      executable,
      `#!/usr/bin/env node
import { readdirSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
const required = ["exec", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "--skip-git-repo-check", "-C", "--output-schema", "--output-last-message", "-"];
if (required.some((item) => !args.includes(item))) process.exit(11);
if ("PRIVATE_CANARY" in process.env) process.exit(12);
const cwd = args[args.indexOf("-C") + 1];
if (readdirSync(cwd).length !== 0) process.exit(13);
const output = args[args.indexOf("--output-last-message") + 1];
writeFileSync(output, JSON.stringify({ schema_version: "v1", verdict: "PASS", total_score: 100, dimensions: { structural_accuracy: 100, behavioral_fidelity: 100, source_modeling: 100, integration_quality: 100, safety_and_evidence: 100 }, issue_codes: [] }));
`,
      "utf8",
    );
    await chmod(executable, 0o700);
    const adapter = new LocalCodexAdapter({
      command: executable,
      environment: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        CODEX_HOME: "/tmp/codex-home",
        OPENAI_API_KEY: "not-a-real-key",
        PRIVATE_CANARY: "must-not-be-inherited",
      },
      timeoutMs: 10_000,
    });
    const score = await adapter.score({
      schema_version: "v1",
      case_alias: "C001",
      metrics: [
        { id: "M001", category: "STRUCTURE", check: "ARTIFACT_SET", passed: true, score: 1, weight: 1, observation: "PASS" },
      ],
      gates: [{ id: "G001", passed: true }],
      findings: [],
    });
    expect(score.verdict).toBe("PASS");
  });

  test("requires closed runtime issue codes for failed Function and MCP gates", () => {
    const baseScore: CodexScore = {
      schema_version: "v1",
      verdict: "FAIL",
      total_score: 50,
      dimensions: {
        structural_accuracy: 100,
        behavioral_fidelity: 0,
        source_modeling: 100,
        integration_quality: 0,
        safety_and_evidence: 100,
      },
      issue_codes: [],
    };
    const envelope: AnonymousEvaluationEnvelope = {
      schema_version: "v1",
      case_alias: "C001",
      metrics: [
        { id: "M016", category: "FUNCTION_RUNTIME", check: "FUNCTION_CORE_UNIT", passed: false, score: 0, weight: 10, observation: "MISMATCH" },
        { id: "M008", category: "MCP_SKILL", check: "MCP_TOOL", passed: false, score: 0, weight: 10, observation: "MISMATCH" },
        { id: "M009", category: "MCP_SKILL", check: "SKILL_CONTRACT", passed: false, score: 0, weight: 10, observation: "MISMATCH" },
        { id: "M017", category: "MCP_SKILL", check: "MCP_PROTOCOL_DRY_RUN", passed: false, score: 0, weight: 10, observation: "MISMATCH" },
        { id: "M018", category: "PAGE_CONTEXT", check: "PAGE_CONTEXT", passed: false, score: 0, weight: 7, observation: "MISMATCH" },
        { id: "M019", category: "MCP_SKILL", check: "MCP_DOCUMENTATION", passed: false, score: 0, weight: 7, observation: "MISMATCH" },
      ],
      gates: [
        { id: "G006", passed: false },
        { id: "G003", passed: false },
      ],
      findings: [
        { metric_id: "M016", artifact: "FUNCTION_CORE", check: "FUNCTION_CORE_UNIT", reason: "FUNCTION_RUNTIME_TEST_FAILED" },
        { metric_id: "M008", artifact: "MCP_TOOL", check: "MCP_TOOL", reason: "MCP_STATIC_CONTRACT_MISMATCH" },
        { metric_id: "M009", artifact: "SKILL", check: "SKILL_CONTRACT", reason: "SKILL_CONTRACT_MISMATCH" },
        { metric_id: "M017", artifact: "MCP_TOOL", check: "MCP_PROTOCOL_DRY_RUN", reason: "MCP_RUNTIME_PROTOCOL_FAILED" },
        { metric_id: "M018", artifact: "PAGE_CONTEXT", check: "PAGE_CONTEXT", reason: "PAGE_CONTEXT_CONTENT_INCOMPLETE" },
        { metric_id: "M019", artifact: "MCP_DOCUMENTATION", check: "MCP_DOCUMENTATION", reason: "MCP_DOCUMENTATION_CONTENT_INCOMPLETE" },
      ],
    };

    expect(() => parseCodexScore(baseScore, envelope)).toThrow("EVALUATOR_UNAVAILABLE");
    expect(parseCodexScore({
      ...baseScore,
      issue_codes: [
        "FUNCTION_CORE_RUNTIME_FAILED",
        "MCP_TOOL_CONTRACT_MISMATCH",
        "SKILL_CONTRACT_MISMATCH",
        "MCP_RUNTIME_DRY_RUN_FAILED",
        "PAGE_CONTEXT_INCOMPLETE",
        "MCP_DOCUMENTATION_INCOMPLETE",
      ],
    }, envelope)).toMatchObject({ verdict: "FAIL" });
  });

  test("shows closed findings to Codex but excludes them from scoring output", () => {
    const envelope: AnonymousEvaluationEnvelope = {
      schema_version: "v1",
      case_alias: "C001",
      metrics: [
        { id: "M001", category: "STRUCTURE", check: "ARTIFACT_SET", passed: false, score: 0, weight: 1, observation: "MISSING" },
      ],
      gates: [{ id: "G001", passed: false }],
      findings: [
        { metric_id: "M001", artifact: "CANDIDATE_PACKAGE", check: "ARTIFACT_SET", reason: "ARTIFACT_MISSING", subject_index: 2 },
      ],
    };
    const score: CodexScore = {
      schema_version: "v1",
      verdict: "FAIL",
      total_score: 0,
      dimensions: {
        structural_accuracy: 0,
        behavioral_fidelity: 100,
        source_modeling: 100,
        integration_quality: 100,
        safety_and_evidence: 100,
      },
      issue_codes: ["STRUCTURE_INCOMPLETE"],
    };

    const prompt = buildCodexPrompt(envelope);
    expect(prompt).toContain('"reason":"ARTIFACT_MISSING"');
    expect(prompt).toContain("Findings must not affect scoring");
    expect(parseCodexScore(score, envelope)).toEqual(score);
    expect(() => parseCodexScore({ ...score, findings: envelope.findings }, envelope)).toThrow();
    expect(() => parseCodexScore({ ...score, recommendations: ["repair it"] }, envelope)).toThrow();
    expect(() => buildCodexPrompt({ ...envelope, findings: [] })).toThrow();
    expect(() => buildCodexPrompt({
      ...envelope,
      findings: [{ ...envelope.findings[0]!, detail: "private text" }],
    } as unknown as AnonymousEvaluationEnvelope)).toThrow();
  });
});
