import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { LocalCodexAdapter } from "../../packages/evaluator/src/codex-adapter.js";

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
writeFileSync(output, JSON.stringify({ schema_version: "v1", verdict: "PASS", total_score: 100, dimensions: { structural_accuracy: 100, behavioral_fidelity: 100, source_modeling: 100, integration_quality: 100, safety_and_evidence: 100 }, issue_codes: [], improvement_priorities: [] }));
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
        { id: "M001", category: "STRUCTURE", passed: true, score: 1, weight: 1, observation: "PASS" },
      ],
      gates: [{ id: "G001", passed: true }],
    });
    expect(score.verdict).toBe("PASS");
  });
});
