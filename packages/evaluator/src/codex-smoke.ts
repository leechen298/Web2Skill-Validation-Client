import { LocalCodexAdapter } from "./codex-adapter.js";

async function main(): Promise<void> {
  try {
    await new LocalCodexAdapter().score({
      schema_version: "v1",
      case_alias: "C999",
      metrics: [
        {
          id: "M999",
          category: "STRUCTURE",
          check: "ARTIFACT_SET",
          passed: true,
          score: 1,
          weight: 1,
          observation: "PASS",
        },
      ],
      gates: [{ id: "G999", passed: true }],
      findings: [],
    });
    process.stdout.write("COMPLETE\n");
  } catch {
    process.stderr.write("EVALUATOR_UNAVAILABLE\n");
    process.exitCode = 2;
  }
}

await main();
