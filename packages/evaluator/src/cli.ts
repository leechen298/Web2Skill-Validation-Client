import path from "node:path";
import { fileURLToPath } from "node:url";
import { LocalCodexAdapter } from "./codex-adapter.js";
import { boundaryErrorCode } from "./errors.js";
import { evaluateCandidate } from "./pipeline.js";

type CliOptions = Readonly<{ caseName: string; candidate: string; out: string }>;

function parseArgs(args: string[]): CliOptions | undefined {
  const values = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    const value = args[index + 1];
    if (key === undefined || value === undefined || !["--case", "--candidate", "--out"].includes(key)) return undefined;
    values.set(key, value);
  }
  const caseName = values.get("--case");
  const candidate = values.get("--candidate");
  const out = values.get("--out");
  return caseName === undefined || candidate === undefined || out === undefined
    ? undefined
    : { caseName, candidate, out };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options === undefined) {
    process.stderr.write("REJECTED_INPUT\n");
    process.exitCode = 2;
    return;
  }
  const evaluatorDirectory = path.dirname(fileURLToPath(import.meta.url));
  const privateRoot = path.resolve(evaluatorDirectory, "../../../validation/private");
  try {
    const result = await evaluateCandidate({
      candidateDirectory: path.resolve(options.candidate),
      privateRoot,
      caseName: options.caseName,
      outputDirectory: path.resolve(options.out),
      adapter: new LocalCodexAdapter(),
    });
    process.stdout.write(`${result.evaluatorAvailable ? "COMPLETE" : "EVALUATOR_UNAVAILABLE"}\n`);
    if (!result.evaluatorAvailable) process.exitCode = 2;
  } catch (error) {
    process.stderr.write(`${boundaryErrorCode(error) ?? "REJECTED_INPUT"}\n`);
    process.exitCode = 2;
  }
}

await main();
