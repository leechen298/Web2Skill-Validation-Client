import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AnonymousEvaluationEnvelopeSchema,
  PublicValidationReportSchema,
  CodexScoreSchema,
  type AnonymousEvaluationEnvelope,
  type CodexScore,
  type PublicValidationReport,
} from "../../contracts/src/report-contracts.js";
import { EvaluationBoundaryError } from "./errors.js";

const FORBIDDEN_REPORT_SHAPES = [
  /https?:\/\//i,
  /(?:^|["'])\/(?:Users|home|private|tmp|var)\//i,
  /[A-Za-z]:\\/,
  /function-core|mcp-tool|SKILL\.md|operation\.json/i,
  /\b(?:function|class|import|export)\s+[A-Za-z_$]/,
  /=>|```/,
  /supplier|vendor|procurement|purchase|供应商|采购|预算|订单|业务/i,
];

export function buildPublicReport(options: {
  envelope: AnonymousEvaluationEnvelope;
  score: CodexScore;
  evaluatorStatus: "COMPLETE" | "EVALUATOR_UNAVAILABLE";
  now?: Date;
  runId?: string;
}): PublicValidationReport {
  const envelope = AnonymousEvaluationEnvelopeSchema.parse(options.envelope);
  if (
    (options.evaluatorStatus === "COMPLETE" &&
      options.score.issue_codes.includes("EVALUATOR_UNAVAILABLE")) ||
    (options.evaluatorStatus === "EVALUATOR_UNAVAILABLE" &&
      (options.score.verdict !== "BLOCKED" ||
        options.score.total_score !== 0 ||
        !options.score.issue_codes.includes("EVALUATOR_UNAVAILABLE")))
  ) {
    throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  return PublicValidationReportSchema.parse({
    schema_version: "v1",
    run_id: options.runId ?? randomUUID(),
    case_alias: envelope.case_alias,
    generated_at: (options.now ?? new Date()).toISOString(),
    evaluator_status: options.evaluatorStatus,
    verdict: options.score.verdict,
    total_score: options.score.total_score,
    dimensions: options.score.dimensions,
    gates: envelope.gates,
    findings: envelope.findings,
    issue_codes: options.score.issue_codes,
  });
}

export function serializeAndScanPublicReport(
  reportInput: PublicValidationReport,
  forbiddenNeedles: readonly string[] = [],
): string {
  const report = PublicValidationReportSchema.parse(reportInput);
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const shapeScanText = serialized.replaceAll('"BUSINESS_VALIDATION"', '""');
  if (FORBIDDEN_REPORT_SHAPES.some((pattern) => pattern.test(shapeScanText))) {
    throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  for (const needle of forbiddenNeedles) {
    if (needle.length > 0 && serialized.includes(needle)) throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  return serialized;
}

export async function writePublicReport(
  outputDirectory: string,
  report: PublicValidationReport,
  forbiddenNeedles: readonly string[] = [],
): Promise<void> {
  const serialized = serializeAndScanPublicReport(report, forbiddenNeedles);
  await mkdir(outputDirectory, { recursive: true });
  const temporary = path.join(outputDirectory, `.report-${randomUUID()}.tmp`);
  const destination = path.join(outputDirectory, "report.json");
  await writeFile(temporary, serialized, { encoding: "utf8", mode: 0o600, flag: "wx" });
  await rename(temporary, destination);
}

export const unavailableScore: CodexScore = CodexScoreSchema.parse({
  schema_version: "v1",
  verdict: "BLOCKED",
  total_score: 0,
  dimensions: Object.freeze({
    structural_accuracy: 0,
    behavioral_fidelity: 0,
    source_modeling: 0,
    integration_quality: 0,
    safety_and_evidence: 0,
  }),
  issue_codes: ["EVALUATOR_UNAVAILABLE"],
});
