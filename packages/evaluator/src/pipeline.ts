import type { PublicValidationReport } from "../../contracts/src/report-contracts.js";
import { readCandidateDirectory, type CandidateLimits } from "./candidate-reader.js";
import { parseCodexScore, type CodexAdapter } from "./codex-adapter.js";
import { EvaluationBoundaryError } from "./errors.js";
import { buildAnonymousEnvelope, verifyPrivateBaselineRuntime } from "./local-evaluator.js";
import { loadPrivateBaseline } from "./private-baseline.js";
import { buildPublicReport, unavailableScore, writePublicReport } from "./report.js";

export type EvaluationResult = Readonly<{
  report: PublicValidationReport;
  evaluatorAvailable: boolean;
}>;

export async function evaluateCandidate(options: {
  candidateDirectory: string;
  privateRoot: string;
  caseName: string;
  outputDirectory?: string;
  adapter: CodexAdapter;
  limits?: CandidateLimits;
  reportForbiddenNeedles?: readonly string[];
}): Promise<EvaluationResult> {
  const candidate = await readCandidateDirectory(options.candidateDirectory, options.limits);
  const baseline = await loadPrivateBaseline(options.privateRoot, options.caseName);
  await verifyPrivateBaselineRuntime(baseline);
  const envelope = await buildAnonymousEnvelope(candidate, baseline);

  let score;
  let evaluatorAvailable = true;
  try {
    score = parseCodexScore(await options.adapter.score(envelope), envelope);
  } catch {
    score = unavailableScore;
    evaluatorAvailable = false;
  }
  const report = buildPublicReport({
    envelope,
    score,
    evaluatorStatus: evaluatorAvailable ? "COMPLETE" : "EVALUATOR_UNAVAILABLE",
  });
  if (options.outputDirectory !== undefined) {
    try {
      await writePublicReport(options.outputDirectory, report, options.reportForbiddenNeedles);
    } catch (error) {
      if (error instanceof EvaluationBoundaryError) throw error;
      throw new EvaluationBoundaryError("REPORT_BLOCKED");
    }
  }
  return Object.freeze({ report, evaluatorAvailable });
}
