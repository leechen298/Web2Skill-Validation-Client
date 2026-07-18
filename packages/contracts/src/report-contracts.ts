import { z } from "zod";

export const CaseAliasSchema = z.string().regex(/^C\d{3}$/);
export const MetricIdSchema = z.string().regex(/^M\d{3}$/);
export const GateIdSchema = z.string().regex(/^G\d{3}$/);

export const ObservationSchema = z.enum(["PASS", "MISSING", "MISMATCH", "UNSAFE", "UNVERIFIED"]);
export const MetricCategorySchema = z.enum([
  "STRUCTURE",
  "INPUT_CONTRACT",
  "REQUEST_CHAIN",
  "SOURCE_PROVENANCE",
  "BINDING",
  "MCP_SKILL",
  "SECRET_SAFETY",
  "EVIDENCE",
  "PREFLIGHT",
  "LIVE_VERIFICATION",
  "EXPORT_INTEGRITY",
]);

export const AnonymousMetricSchema = z
  .object({
    id: MetricIdSchema,
    category: MetricCategorySchema,
    passed: z.boolean(),
    score: z.number().min(0).max(1),
    weight: z.number().int().min(1).max(10),
    observation: ObservationSchema,
  })
  .strict();

export const AnonymousGateSchema = z
  .object({
    id: GateIdSchema,
    passed: z.boolean(),
  })
  .strict();

export const AnonymousEvaluationEnvelopeSchema = z
  .object({
    schema_version: z.literal("v1"),
    case_alias: CaseAliasSchema,
    metrics: z.array(AnonymousMetricSchema).min(1).max(100),
    gates: z.array(AnonymousGateSchema).min(1).max(30),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.metrics.map((metric) => metric.id)).size !== value.metrics.length) {
      context.addIssue({ code: "custom", path: ["metrics"], message: "metric ids must be unique" });
    }
    if (new Set(value.gates.map((gate) => gate.id)).size !== value.gates.length) {
      context.addIssue({ code: "custom", path: ["gates"], message: "gate ids must be unique" });
    }
  });

export const VerdictSchema = z.enum(["PASS", "PARTIAL", "FAIL", "BLOCKED"]);
export const IssueCodeSchema = z.enum([
  "STRUCTURE_INCOMPLETE",
  "INPUT_CONTRACT_MISMATCH",
  "EVIDENCE_COVERAGE_LOW",
  "SOURCE_PROVENANCE_INCOMPLETE",
  "REQUEST_CHAIN_MISMATCH",
  "MCP_SKILL_CONTRACT_MISMATCH",
  "SECRET_LEAK_RISK",
  "PREFLIGHT_INCOMPLETE",
  "LIVE_VERIFICATION_MISSING",
  "EXPORT_INTEGRITY_FAILED",
  "EVALUATOR_UNAVAILABLE",
]);
export const PriorityCodeSchema = z.enum([
  "P0_SECRET_SAFETY",
  "P0_EXPORT_INTEGRITY",
  "P1_REQUEST_CHAIN",
  "P1_MCP_SKILL_CONSISTENCY",
  "P1_PREFLIGHT_AND_LIVE",
  "P2_INPUT_AND_SOURCE_MODELING",
  "P2_EVIDENCE_COVERAGE",
  "RESTORE_EVALUATOR",
]);

export const DimensionScoresSchema = z
  .object({
    structural_accuracy: z.number().int().min(0).max(100),
    behavioral_fidelity: z.number().int().min(0).max(100),
    source_modeling: z.number().int().min(0).max(100),
    integration_quality: z.number().int().min(0).max(100),
    safety_and_evidence: z.number().int().min(0).max(100),
  })
  .strict();

export const CodexScoreSchema = z
  .object({
    schema_version: z.literal("v1"),
    verdict: VerdictSchema,
    total_score: z.number().int().min(0).max(100),
    dimensions: DimensionScoresSchema,
    issue_codes: z.array(IssueCodeSchema).max(11),
    improvement_priorities: z.array(PriorityCodeSchema).max(8),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.issue_codes).size !== value.issue_codes.length) {
      context.addIssue({ code: "custom", path: ["issue_codes"], message: "issue codes must be unique" });
    }
    if (new Set(value.improvement_priorities).size !== value.improvement_priorities.length) {
      context.addIssue({ code: "custom", path: ["improvement_priorities"], message: "priority codes must be unique" });
    }
  });

export const EvaluatorStatusSchema = z.enum(["COMPLETE", "EVALUATOR_UNAVAILABLE"]);

export const PublicValidationReportSchema = z
  .object({
    schema_version: z.literal("v1"),
    run_id: z.string().uuid(),
    case_alias: CaseAliasSchema,
    generated_at: z.string().datetime({ offset: true }),
    evaluator_status: EvaluatorStatusSchema,
    verdict: VerdictSchema,
    total_score: z.number().int().min(0).max(100),
    dimensions: DimensionScoresSchema,
    gates: z.array(AnonymousGateSchema).max(30),
    issue_codes: z.array(IssueCodeSchema).max(11),
    improvement_priorities: z.array(PriorityCodeSchema).max(8),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.gates.map((gate) => gate.id)).size !== value.gates.length) {
      context.addIssue({ code: "custom", path: ["gates"], message: "gate ids must be unique" });
    }
    if (new Set(value.issue_codes).size !== value.issue_codes.length) {
      context.addIssue({ code: "custom", path: ["issue_codes"], message: "issue codes must be unique" });
    }
    if (new Set(value.improvement_priorities).size !== value.improvement_priorities.length) {
      context.addIssue({ code: "custom", path: ["improvement_priorities"], message: "priority codes must be unique" });
    }
  });

export type AnonymousMetric = z.infer<typeof AnonymousMetricSchema>;
export type AnonymousGate = z.infer<typeof AnonymousGateSchema>;
export type AnonymousEvaluationEnvelope = z.infer<typeof AnonymousEvaluationEnvelopeSchema>;
export type CodexScore = z.infer<typeof CodexScoreSchema>;
export type PublicValidationReport = z.infer<typeof PublicValidationReportSchema>;
