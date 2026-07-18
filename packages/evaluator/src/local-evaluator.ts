import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import {
  AnonymousEvaluationEnvelopeSchema,
  type AnonymousEvaluationEnvelope,
  type AnonymousMetric,
} from "../../contracts/src/report-contracts.js";
import { candidateJson, candidateText, type SafeCandidate } from "./candidate-reader.js";
import {
  IndependentOperationSchema,
  type IndependentOperation,
  type PrivateBaseline,
  type PrivateMetricAssertion,
} from "./private-baseline.js";

const CapabilityDraftViewSchema = z
  .object({
    status: z.enum(["ready", "needs_clarification", "unsupported"]),
    provenance: z.array(
      z
        .object({
          field: z.string().min(1),
          source: z.enum(["provided", "context", "constant", "prior_response"]),
          evidenceRefs: z.array(z.string().min(1)).min(1),
        })
        .passthrough(),
    ),
    requestChain: z.array(
      z
        .object({
          evidenceRefs: z.array(z.string().min(1)).min(1),
          inputMappings: z.array(
            z.object({ evidenceRefs: z.array(z.string().min(1)).min(1) }).passthrough(),
          ),
        })
        .passthrough(),
    ),
    missingEvidence: z.array(z.unknown()),
  })
  .passthrough();

const PreflightViewSchema = z
  .object({
    status: z.enum(["passed", "failed"]),
    capabilityDraftHash: z.string().regex(/^[a-f0-9]{64}$/),
    operationHash: z.string().regex(/^[a-f0-9]{64}$/),
    generatedArtifactHashes: z.record(z.string(), z.string().regex(/^[a-f0-9]{64}$/)),
    checks: z.array(z.object({ status: z.enum(["passed", "failed"]) }).passthrough()).min(1),
  })
  .passthrough();

const ApprovalViewSchema = z
  .object({
    decision: z.literal("approved"),
    preflightStatus: z.literal("passed"),
    artifacts: z
      .array(
        z
          .object({
            relativePath: z.string().min(1),
            sha256: z.string().regex(/^[a-f0-9]{64}$/),
          })
          .passthrough(),
      )
      .min(1),
  })
  .passthrough();

const LiveViewSchema = z
  .object({
    status: z.enum(["passed", "failed"]),
    isError: z.boolean(),
    inputHash: z.string().regex(/^[a-f0-9]{64}$/),
    resultHash: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .passthrough();

const ManifestViewSchema = z
  .object({
    schemaVersion: z.literal("v0"),
    files: z.array(
      z
        .object({
          relativePath: z.string().min(1),
          sha256: z.string().regex(/^[a-f0-9]{64}$/),
          sanitized: z.literal(true),
        })
        .passthrough(),
    ),
  })
  .passthrough();

type CandidateViews = Readonly<{
  operation: IndependentOperation | undefined;
  functionCore: string | undefined;
  mcpSource: string | undefined;
  skill: string | undefined;
  capabilityDraft: z.infer<typeof CapabilityDraftViewSchema> | undefined;
  preflight: z.infer<typeof PreflightViewSchema> | undefined;
  approval: z.infer<typeof ApprovalViewSchema> | undefined;
  live: z.infer<typeof LiveViewSchema> | undefined;
  manifest: z.infer<typeof ManifestViewSchema> | undefined;
}>;

function safeParse<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function parseCandidateViews(candidate: SafeCandidate): CandidateViews {
  const operationValue =
    candidateJson(candidate, "function-core/operation.json") ?? candidateJson(candidate, "operation.json");
  return Object.freeze({
    operation: safeParse(IndependentOperationSchema, operationValue),
    functionCore: candidateText(candidate, "function-core/index.mjs"),
    mcpSource: candidateText(candidate, "mcp-tool/index.mjs"),
    skill: candidateText(candidate, "SKILL.md"),
    capabilityDraft: safeParse(CapabilityDraftViewSchema, candidateJson(candidate, "capability-draft.json")),
    preflight: safeParse(PreflightViewSchema, candidateJson(candidate, "preflight-report.json")),
    approval: safeParse(ApprovalViewSchema, candidateJson(candidate, "approval-audit.json")),
    live: safeParse(LiveViewSchema, candidateJson(candidate, "live-verification.json")),
    manifest: safeParse(ManifestViewSchema, candidateJson(candidate, "export-manifest.json")),
  });
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (typeof value === "object" && value !== null) {
    return `{${Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => `${JSON.stringify(key)}:${stable(nested)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function normalizedInputs(operation: IndependentOperation): unknown {
  return operation.inputs
    .map((input) => ({ name: input.name, type: input.type, required: input.required }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

function endpointShape(urlText: string): unknown {
  const url = new URL(urlText);
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    pathname = "INVALID_PERCENT_ENCODING";
  }
  return {
    pathname: pathname.replace(/\{[^}]+\}/g, "{}"),
    queryKeys: [...url.searchParams.keys()].sort(),
  };
}

function jsonShape(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(jsonShape);
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [key, jsonShape(nested)]));
  }
  return typeof value;
}

function normalizedRequestChain(operation: IndependentOperation): unknown {
  return {
    authentication: operation.authentication,
    sideEffect: operation.sideEffect,
    outputStepIndex: operation.steps.findIndex((step) => step.stepId === operation.outputStepId),
    steps: operation.steps.map((step) => ({
      method: step.method,
      authentication: step.authentication,
      endpoint: endpointShape(step.url),
      headerNames: Object.keys(step.headers).map((name) => name.toLowerCase()).sort(),
      bodyShape: step.bodyTemplate === undefined ? undefined : jsonShape(step.bodyTemplate),
      successStatusCodes: [...step.successStatusCodes].sort((left, right) => left - right),
    })),
    successRule: {
      kind: operation.successRule.kind,
      outputRequired: operation.successRule.outputRequired,
      forbiddenOutputKeys: [...operation.successRule.forbiddenOutputKeys].sort(),
      requiredOutputPaths: operation.successRule.requiredOutputPaths.map((segments) => segments.join(".")),
    },
  };
}

function normalizedBindings(operation: IndependentOperation): unknown {
  const stepIndexes = new Map(operation.steps.map((step, index) => [step.stepId, index]));
  return operation.steps.map((step) =>
    step.bindings.map((binding) => ({
      source:
        binding.source.kind === "input"
          ? { kind: "input", inputName: binding.source.inputName }
          : {
              kind: "prior_response",
              stepIndex: stepIndexes.get(binding.source.stepId),
              path: binding.source.path,
            },
      location: binding.location,
      path: binding.path,
    })),
  );
}

function sourceFeatures(source: string): Readonly<Record<string, boolean>> {
  return Object.freeze({
    execute: /export\s+(?:async\s+)?function\s+execute\b|export\s*\{[^}]*\bexecute\b/s.test(source),
    prepareStep: /export\s+function\s+prepareStep\b|export\s*\{[^}]*\bprepareStep\b/s.test(source),
    embeddedPlan: /\bconst\s+plan\s*=/.test(source),
    runtimeCredentialSanitization: /REDACTED_RUNTIME_SECRET|sanitizeRuntimeValue/.test(source),
    mcpServer: /\bMcpServer\b/.test(source),
    stdioTransport: /\bStdioServerTransport\b/.test(source),
    toolRegistration: /registerTool|\.tool\s*\(/.test(source),
    functionCoreImport: /function-core\/index\.mjs/.test(source),
    dryRunPolicy: /WEB2SKILL_DRY_RUN/.test(source),
  });
}

function includesBaselineFeatures(candidate: string, baseline: string, keys: string[]): boolean {
  const candidateFeatures = sourceFeatures(candidate);
  const baselineFeatures = sourceFeatures(baseline);
  return keys.every((key) => baselineFeatures[key] !== true || candidateFeatures[key] === true);
}

function skillContract(skill: string, toolName: string): boolean {
  return (
    /^---\nname:\s*["']?[a-z][a-z0-9-]*["']?\ndescription:\s*.+\n---\n/s.test(skill) &&
    skill.includes("## Inputs") &&
    skill.includes("## Safety") &&
    (skill.includes(`\`${toolName}\``) || skill.includes(toolName))
  );
}

const FORBIDDEN_HEADER = /^(?:authorization|cookie|set-cookie|proxy-authorization|x-api-key|x-csrf-token|x-xsrf-token)$/i;
const SECRET_VALUE = /(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|\bBearer\s+[A-Za-z0-9._~+/=-]{8,}|\bBasic\s+[A-Za-z0-9+/=]{8,}|\b(?:ghp|github_pat|sk)-[A-Za-z0-9_-]{12,})/i;
const HARDCODED_CREDENTIAL_ASSIGNMENT = /\b(?:authorization|cookie|password|api[-_]?key)\s*[:=]\s*["'][^"'${}]{8,}["']/i;

function operationSecretsSafe(operation: IndependentOperation): boolean {
  for (const step of operation.steps) {
    const url = new URL(step.url);
    if (url.username !== "" || url.password !== "") return false;
    if (Object.keys(step.headers).some((name) => FORBIDDEN_HEADER.test(name))) return false;
    if (Object.values(step.headers).some((value) => SECRET_VALUE.test(value))) return false;
    if (step.bodyTemplate !== undefined && SECRET_VALUE.test(JSON.stringify(step.bodyTemplate))) return false;
  }
  return !SECRET_VALUE.test(operation.description) && operation.inputs.every((input) => !SECRET_VALUE.test(input.description));
}

function candidateFilesSecretsSafe(candidate: SafeCandidate): boolean {
  for (const [relativePath, content] of candidate.files) {
    const text = candidateText(candidate, relativePath);
    const byteScanText = new TextDecoder("utf-8").decode(content);
    if (
      SECRET_VALUE.test(byteScanText) ||
      (text !== undefined &&
        (["function-core/index.mjs", "SKILL.md"].includes(relativePath) &&
          HARDCODED_CREDENTIAL_ASSIGNMENT.test(text)))
    ) {
      return false;
    }
  }
  return true;
}

function evidenceCoverage(operation: IndependentOperation, draft: CandidateViews["capabilityDraft"]): boolean {
  if (
    operation.evidenceRefs.length === 0 ||
    operation.inputs.some((input) => input.evidenceRefs.length === 0) ||
    operation.steps.some((step) => step.evidenceRefs.length === 0) ||
    operation.successRule.evidenceRefs.length === 0
  ) {
    return false;
  }
  return (
    draft !== undefined &&
    draft.status === "ready" &&
    draft.missingEvidence.length === 0 &&
    draft.provenance.every((item) => item.evidenceRefs.length > 0) &&
    draft.requestChain.every(
      (step) => step.evidenceRefs.length > 0 && step.inputMappings.every((mapping) => mapping.evidenceRefs.length > 0),
    )
  );
}

function manifestIntegrity(candidate: SafeCandidate, manifest: CandidateViews["manifest"]): boolean {
  if (manifest === undefined || manifest.files.length === 0) return false;
  const seen = new Set<string>();
  for (const file of manifest.files) {
    if (
      path.posix.isAbsolute(file.relativePath) ||
      file.relativePath.includes("\\") ||
      file.relativePath.split("/").includes("..") ||
      seen.has(file.relativePath)
    ) {
      return false;
    }
    seen.add(file.relativePath);
    const content = candidate.files.get(file.relativePath);
    if (content === undefined || createHash("sha256").update(content).digest("hex") !== file.sha256) return false;
  }
  const expected = [...candidate.files.keys()].filter((relativePath) => relativePath !== "export-manifest.json").sort();
  return stable([...seen].sort()) === stable(expected);
}

function missingForCheck(check: PrivateMetricAssertion["check"], views: CandidateViews): boolean {
  switch (check) {
    case "OPERATION_SCHEMA":
    case "INPUT_CONTRACT":
    case "REQUEST_CHAIN":
    case "BINDINGS":
    case "SECRET_SAFETY":
    case "EVIDENCE_COVERAGE":
      return views.operation === undefined;
    case "SOURCE_PROVENANCE":
      return views.capabilityDraft === undefined;
    case "FUNCTION_CORE":
      return views.functionCore === undefined;
    case "MCP_TOOL":
      return views.mcpSource === undefined;
    case "SKILL_CONTRACT":
      return views.skill === undefined;
    case "PREFLIGHT":
      return views.preflight === undefined;
    case "APPROVAL":
      return views.approval === undefined;
    case "LIVE_VERIFICATION":
      return views.live === undefined;
    case "EXPORT_MANIFEST":
      return views.manifest === undefined;
    case "ARTIFACT_SET":
      return false;
  }
}

function evaluateCheck(
  assertion: PrivateMetricAssertion,
  candidate: SafeCandidate,
  views: CandidateViews,
  baseline: PrivateBaseline,
): boolean {
  const operation = views.operation;
  switch (assertion.check) {
    case "ARTIFACT_SET":
      return baseline.caseDefinition.requiredArtifacts.every((artifact) => candidate.files.has(artifact));
    case "OPERATION_SCHEMA":
      return operation !== undefined;
    case "INPUT_CONTRACT":
      return operation !== undefined && stable(normalizedInputs(operation)) === stable(normalizedInputs(baseline.operation));
    case "REQUEST_CHAIN":
      return operation !== undefined && stable(normalizedRequestChain(operation)) === stable(normalizedRequestChain(baseline.operation));
    case "BINDINGS":
      return operation !== undefined && stable(normalizedBindings(operation)) === stable(normalizedBindings(baseline.operation));
    case "SOURCE_PROVENANCE": {
      if (views.capabilityDraft === undefined) return false;
      const actual = views.capabilityDraft.provenance
        .map(({ field, source }) => ({ field, source }))
        .sort((left, right) => left.field.localeCompare(right.field));
      const expected = [...baseline.caseDefinition.expectedProvenance].sort((left, right) =>
        left.field.localeCompare(right.field),
      );
      return stable(actual) === stable(expected);
    }
    case "FUNCTION_CORE":
      return (
        views.functionCore !== undefined &&
        includesBaselineFeatures(views.functionCore, baseline.functionCore, [
          "execute",
          "prepareStep",
          "embeddedPlan",
          "runtimeCredentialSanitization",
        ])
      );
    case "MCP_TOOL":
      return (
        views.mcpSource !== undefined &&
        operation !== undefined &&
        baseline.mcpConfig.sideEffect === operation.sideEffect &&
        baseline.mcpConfig.authentication === operation.authentication &&
        includesBaselineFeatures(views.mcpSource, baseline.mcpSource, [
          "mcpServer",
          "stdioTransport",
          "toolRegistration",
          "functionCoreImport",
          "dryRunPolicy",
        ])
      );
    case "SKILL_CONTRACT":
      return (
        views.skill !== undefined &&
        operation !== undefined &&
        skillContract(baseline.skill, baseline.mcpConfig.toolName) &&
        skillContract(views.skill, operation.name)
      );
    case "SECRET_SAFETY":
      return operation !== undefined && operationSecretsSafe(operation) && candidateFilesSecretsSafe(candidate);
    case "EVIDENCE_COVERAGE":
      return operation !== undefined && evidenceCoverage(operation, views.capabilityDraft);
    case "PREFLIGHT":
      return views.preflight !== undefined && views.preflight.status === "passed" && views.preflight.checks.every((check) => check.status === "passed");
    case "APPROVAL":
      return views.approval !== undefined && views.approval.decision === "approved" && views.approval.preflightStatus === "passed";
    case "LIVE_VERIFICATION":
      return views.live !== undefined && views.live.status === "passed" && !views.live.isError;
    case "EXPORT_MANIFEST":
      return manifestIntegrity(candidate, views.manifest);
  }
}

function observationFor(assertion: PrivateMetricAssertion, passed: boolean, missing: boolean): AnonymousMetric["observation"] {
  if (passed) return "PASS";
  if (missing) return "MISSING";
  if (assertion.check === "SECRET_SAFETY" || assertion.check === "EXPORT_MANIFEST") return "UNSAFE";
  if (["PREFLIGHT", "APPROVAL", "LIVE_VERIFICATION"].includes(assertion.check)) return "UNVERIFIED";
  return "MISMATCH";
}

export function buildAnonymousEnvelope(candidate: SafeCandidate, baseline: PrivateBaseline): AnonymousEvaluationEnvelope {
  const views = parseCandidateViews(candidate);
  const metrics = baseline.assertions.metrics.map((assertion) => {
    const passed = evaluateCheck(assertion, candidate, views, baseline);
    return {
      id: assertion.id,
      category: assertion.category,
      passed,
      score: passed ? 1 : 0,
      weight: assertion.weight,
      observation: observationFor(assertion, passed, missingForCheck(assertion.check, views)),
    };
  });
  const passedById = new Map(metrics.map((metric) => [metric.id, metric.passed]));
  const gates = baseline.assertions.gates.map((gate) => ({
    id: gate.id,
    passed: gate.metricIds.every((metricId) => passedById.get(metricId) === true),
  }));
  return AnonymousEvaluationEnvelopeSchema.parse({
    schema_version: "v1",
    case_alias: baseline.caseDefinition.alias,
    metrics,
    gates,
  });
}
