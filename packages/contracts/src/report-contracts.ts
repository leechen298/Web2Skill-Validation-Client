import { z } from "zod";

export const CaseAliasSchema = z.string().regex(/^C\d{3}$/);
export const MetricIdSchema = z.string().regex(/^M\d{3}$/);
export const GateIdSchema = z.string().regex(/^G\d{3}$/);

export const ObservationSchema = z.enum(["PASS", "MISSING", "MISMATCH", "UNSAFE", "UNVERIFIED"]);
export const MetricCategorySchema = z.enum([
  "STRUCTURE",
  "INPUT_CONTRACT",
  "REQUEST_CHAIN",
  "FUNCTION_RUNTIME",
  "SOURCE_PROVENANCE",
  "BINDING",
  "MCP_SKILL",
  "PAGE_CONTEXT",
  "SECRET_SAFETY",
  "EVIDENCE",
  "PREFLIGHT",
  "LIVE_VERIFICATION",
  "EXPORT_INTEGRITY",
]);

export const FindingCheckSchema = z.enum([
  "ARTIFACT_SET",
  "OPERATION_SCHEMA",
  "INPUT_CONTRACT",
  "REQUEST_CHAIN",
  "BINDINGS",
  "SOURCE_PROVENANCE",
  "FUNCTION_CORE",
  "FUNCTION_CORE_UNIT",
  "MCP_TOOL",
  "MCP_PROTOCOL_DRY_RUN",
  "MCP_DOCUMENTATION",
  "SKILL_CONTRACT",
  "PAGE_CONTEXT",
  "SECRET_SAFETY",
  "EVIDENCE_COVERAGE",
  "PREFLIGHT",
  "APPROVAL",
  "LIVE_VERIFICATION",
  "EXPORT_MANIFEST",
]);

export const AnonymousMetricSchema = z
  .object({
    id: MetricIdSchema,
    category: MetricCategorySchema,
    check: FindingCheckSchema,
    passed: z.boolean(),
    score: z.number().min(0).max(1),
    weight: z.number().int().min(1).max(10),
    observation: ObservationSchema,
  })
  .strict();

export const PublicMetricSchema = AnonymousMetricSchema.omit({ weight: true }).strict();

export const AnonymousGateSchema = z
  .object({
    id: GateIdSchema,
    passed: z.boolean(),
  })
  .strict();

export const FindingArtifactSchema = z.enum([
  "CANDIDATE_PACKAGE",
  "CAPABILITY_DRAFT",
  "OPERATION",
  "FUNCTION_CORE",
  "MCP_TOOL",
  "MCP_DOCUMENTATION",
  "SKILL",
  "PAGE_CONTEXT",
  "PREFLIGHT_REPORT",
  "APPROVAL_AUDIT",
  "LIVE_VERIFICATION",
  "EXPORT_MANIFEST",
]);

export const FindingReasonSchema = z.enum([
  "ARTIFACT_MISSING",
  "OPERATION_MISSING",
  "OPERATION_SCHEMA_INVALID",
  "INPUT_CONTRACT_MISMATCH",
  "INPUT_COUNT_MISMATCH",
  "INPUT_NAME_MISMATCH",
  "INPUT_TYPE_MISMATCH",
  "INPUT_REQUIREDNESS_MISMATCH",
  "REQUEST_CHAIN_MISMATCH",
  "REQUEST_STEP_COUNT_MISMATCH",
  "REQUEST_METHOD_MISMATCH",
  "REQUEST_ORIGIN_POLICY_MISMATCH",
  "REQUEST_ENDPOINT_SHAPE_MISMATCH",
  "REQUEST_STATIC_QUERY_MISMATCH",
  "REQUEST_HEADER_POLICY_MISMATCH",
  "REQUEST_BODY_SHAPE_MISMATCH",
  "REQUEST_SUCCESS_STATUS_MISMATCH",
  "REQUEST_SUCCESS_RULE_MISMATCH",
  "BINDING_MISMATCH",
  "BINDING_SOURCE_MISMATCH",
  "BINDING_LOCATION_MISMATCH",
  "BINDING_TARGET_MISMATCH",
  "SOURCE_PROVENANCE_MISMATCH",
  "PROVENANCE_SOURCE_MISMATCH",
  "PROVENANCE_EVIDENCE_MISSING",
  "FUNCTION_STATIC_CONTRACT_MISMATCH",
  "FUNCTION_STATIC_IMPORT_INVALID",
  "FUNCTION_STATIC_EXPORT_MISSING",
  "FUNCTION_STATIC_REQUEST_PREPARATION_MISMATCH",
  "FUNCTION_STATIC_EXECUTION_MISMATCH",
  "FUNCTION_RUNTIME_TEST_FAILED",
  "FUNCTION_RUNTIME_IMPORT_FAILED",
  "FUNCTION_RUNTIME_INPUT_REJECTION_MISMATCH",
  "FUNCTION_RUNTIME_REQUEST_MISMATCH",
  "FUNCTION_RUNTIME_OUTPUT_MISMATCH",
  "FUNCTION_RUNTIME_EXPECTED_FAILURE_NOT_OBSERVED",
  "FUNCTION_RUNTIME_TIMEOUT",
  "FUNCTION_RUNTIME_SANDBOX_VIOLATION",
  "FUNCTION_RUNTIME_PROTOCOL_FAILED",
  "MCP_STATIC_CONTRACT_MISMATCH",
  "MCP_STATIC_TOOL_NAME_MISMATCH",
  "MCP_STATIC_INPUT_SCHEMA_MISMATCH",
  "MCP_STATIC_INPUT_WRAPPER_MISMATCH",
  "MCP_STATIC_ANNOTATIONS_MISMATCH",
  "MCP_STATIC_HANDLER_INPUT_MISMATCH",
  "MCP_STATIC_DRY_RUN_GUARD_MISSING",
  "MCP_STATIC_STDIO_SETUP_MISSING",
  "MCP_STATIC_LOCAL_IMPORT_INVALID",
  "MCP_RUNTIME_PROTOCOL_FAILED",
  "MCP_RUNTIME_PROCESS_START_FAILED",
  "MCP_RUNTIME_TOOL_LIST_MISMATCH",
  "MCP_RUNTIME_DRY_RUN_RECEIPT_MISMATCH",
  "MCP_RUNTIME_INVALID_INPUT_NOT_REJECTED",
  "MCP_RUNTIME_TIMEOUT",
  "MCP_RUNTIME_SANDBOX_VIOLATION",
  "MCP_DOCUMENTATION_MISSING",
  "MCP_DOCUMENTATION_CONTENT_INCOMPLETE",
  "MCP_DOCUMENTATION_TOOL_COVERAGE_INCOMPLETE",
  "MCP_DOCUMENTATION_CALL_CONTRACT_INCOMPLETE",
  "MCP_DOCUMENTATION_EXAMPLES_INCOMPLETE",
  "SKILL_CONTRACT_MISMATCH",
  "SKILL_FRONTMATTER_MISMATCH",
  "SKILL_CONTENT_INCOMPLETE",
  "SKILL_SECTION_MISSING",
  "SKILL_TOOL_MISMATCH",
  "SKILL_TOOL_GUIDANCE_INCOMPLETE",
  "SKILL_INPUTS_MISMATCH",
  "SKILL_HANDOFF_MISMATCH",
  "SKILL_WORKFLOW_MISMATCH",
  "SKILL_OUTPUT_MISMATCH",
  "SKILL_FAILURE_HANDLING_MISMATCH",
  "SKILL_DRY_RUN_MISMATCH",
  "SKILL_SIDE_EFFECT_MISMATCH",
  "SKILL_CONFIRMATION_MISMATCH",
  "SKILL_NO_RETRY_MISSING",
  "SKILL_EXAMPLES_INCOMPLETE",
  "PAGE_CONTEXT_MISSING",
  "PAGE_CONTEXT_FRONTMATTER_INVALID",
  "PAGE_CONTEXT_CONTENT_INCOMPLETE",
  "PAGE_CONTEXT_TOOL_COVERAGE_INCOMPLETE",
  "PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE",
  "SECRET_SAFETY_FAILED",
  "EVIDENCE_COVERAGE_INCOMPLETE",
  "PREFLIGHT_INCOMPLETE",
  "APPROVAL_INCOMPLETE",
  "LIVE_VERIFICATION_INCOMPLETE",
  "EXPORT_INTEGRITY_FAILED",
]);

export const FindingBehaviorSchema = z.enum([
  "SUCCESS_PATH",
  "FAILURE_PATH",
  "INPUT_REJECTION",
  "REQUEST_SEQUENCE",
  "STOP_ON_FAILURE",
  "NO_AUTOMATIC_RETRY",
  "ORIGIN_POLICY",
  "DEPENDENT_OPTION",
  "REQUIRED_OUTPUT",
  "BUSINESS_VALIDATION",
  "RECEIPT_VALIDATION",
  "PROTOCOL_INITIALIZE",
  "TOOL_DISCOVERY",
  "VALID_DRY_RUN",
  "INVALID_INPUT_REJECTION",
  "POLICY_SUMMARY",
  "OPERATION_SUMMARY",
  "NETWORK_ISOLATION",
  "FILESYSTEM_ISOLATION",
  "PROCESS_ISOLATION",
  "WORKER_ISOLATION",
]);

export const AnonymousFindingSchema = z
  .object({
    metric_id: MetricIdSchema,
    artifact: FindingArtifactSchema,
    check: FindingCheckSchema,
    reason: FindingReasonSchema,
    subject_index: z.number().int().min(0).max(100).optional(),
    behavior: FindingBehaviorSchema.optional(),
  })
  .strict();

export const AnonymousEvaluationEnvelopeSchema = z
  .object({
    schema_version: z.literal("v1"),
    case_alias: CaseAliasSchema,
    metrics: z.array(AnonymousMetricSchema).min(1).max(100),
    gates: z.array(AnonymousGateSchema).min(1).max(30),
    findings: z.array(AnonymousFindingSchema).max(500),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.metrics.map((metric) => metric.id)).size !== value.metrics.length) {
      context.addIssue({ code: "custom", path: ["metrics"], message: "metric ids must be unique" });
    }
    if (new Set(value.gates.map((gate) => gate.id)).size !== value.gates.length) {
      context.addIssue({ code: "custom", path: ["gates"], message: "gate ids must be unique" });
    }
    const metrics = new Map(value.metrics.map((metric) => [metric.id, metric]));
    const findingKeys = new Set<string>();
    value.findings.forEach((finding, index) => {
      const metric = metrics.get(finding.metric_id);
      if (metric === undefined || metric.passed) {
        context.addIssue({
          code: "custom",
          path: ["findings", index, "metric_id"],
          message: "finding must reference a failed metric",
        });
      }
      if (metric !== undefined && metric.check !== finding.check) {
        context.addIssue({
          code: "custom",
          path: ["findings", index, "check"],
          message: "finding check must match its metric",
        });
      }
      const key = JSON.stringify(finding);
      if (findingKeys.has(key)) {
        context.addIssue({ code: "custom", path: ["findings", index], message: "findings must be unique" });
      }
      findingKeys.add(key);
    });
    const findingMetricIds = new Set(value.findings.map((finding) => finding.metric_id));
    value.metrics.forEach((metric, index) => {
      if (!metric.passed && !findingMetricIds.has(metric.id)) {
        context.addIssue({
          code: "custom",
          path: ["metrics", index],
          message: "failed metric must have a finding",
        });
      }
    });
  });

export const VerdictSchema = z.enum(["PASS", "PARTIAL", "FAIL", "BLOCKED"]);
export const IssueCodeSchema = z.enum([
  "STRUCTURE_INCOMPLETE",
  "INPUT_CONTRACT_MISMATCH",
  "EVIDENCE_COVERAGE_LOW",
  "SOURCE_PROVENANCE_INCOMPLETE",
  "REQUEST_CHAIN_MISMATCH",
  "MCP_TOOL_CONTRACT_MISMATCH",
  "MCP_RUNTIME_DRY_RUN_FAILED",
  "MCP_DOCUMENTATION_INCOMPLETE",
  "SKILL_CONTRACT_MISMATCH",
  "PAGE_CONTEXT_INCOMPLETE",
  "FUNCTION_CORE_RUNTIME_FAILED",
  "SECRET_LEAK_RISK",
  "PREFLIGHT_INCOMPLETE",
  "LIVE_VERIFICATION_MISSING",
  "EXPORT_INTEGRITY_FAILED",
  "EVALUATOR_UNAVAILABLE",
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
    issue_codes: z.array(IssueCodeSchema).max(20),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.issue_codes).size !== value.issue_codes.length) {
      context.addIssue({ code: "custom", path: ["issue_codes"], message: "issue codes must be unique" });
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
    metrics: z.array(PublicMetricSchema).min(1).max(100),
    gates: z.array(AnonymousGateSchema).max(30),
    findings: z.array(AnonymousFindingSchema).max(500),
    issue_codes: z.array(IssueCodeSchema).max(20),
  })
  .strict()
  .superRefine((value, context) => {
    if (new Set(value.metrics.map((metric) => metric.id)).size !== value.metrics.length) {
      context.addIssue({ code: "custom", path: ["metrics"], message: "metric ids must be unique" });
    }
    if (new Set(value.gates.map((gate) => gate.id)).size !== value.gates.length) {
      context.addIssue({ code: "custom", path: ["gates"], message: "gate ids must be unique" });
    }
    if (new Set(value.issue_codes).size !== value.issue_codes.length) {
      context.addIssue({ code: "custom", path: ["issue_codes"], message: "issue codes must be unique" });
    }
    const metrics = new Map(value.metrics.map((metric) => [metric.id, metric]));
    value.findings.forEach((finding, index) => {
      const metric = metrics.get(finding.metric_id);
      if (metric === undefined || metric.passed || metric.check !== finding.check) {
        context.addIssue({
          code: "custom",
          path: ["findings", index],
          message: "finding must match one failed metric",
        });
      }
    });
  });

export type AnonymousMetric = z.infer<typeof AnonymousMetricSchema>;
export type PublicMetric = z.infer<typeof PublicMetricSchema>;
export type AnonymousGate = z.infer<typeof AnonymousGateSchema>;
export type FindingArtifact = z.infer<typeof FindingArtifactSchema>;
export type FindingCheck = z.infer<typeof FindingCheckSchema>;
export type FindingReason = z.infer<typeof FindingReasonSchema>;
export type FindingBehavior = z.infer<typeof FindingBehaviorSchema>;
export type AnonymousFinding = z.infer<typeof AnonymousFindingSchema>;
export type AnonymousEvaluationEnvelope = z.infer<typeof AnonymousEvaluationEnvelopeSchema>;
export type CodexScore = z.infer<typeof CodexScoreSchema>;
export type PublicValidationReport = z.infer<typeof PublicValidationReportSchema>;
