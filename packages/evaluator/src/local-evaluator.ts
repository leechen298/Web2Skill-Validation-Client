import { createHash } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { z } from "zod";
import {
  AnonymousEvaluationEnvelopeSchema,
  type AnonymousEvaluationEnvelope,
  type AnonymousFinding,
  type AnonymousMetric,
  type FindingBehavior,
  type FindingReason,
} from "../../contracts/src/report-contracts.js";
import { candidateJson, candidateText, type SafeCandidate } from "./candidate-reader.js";
import {
  CapabilityBundleSchema,
  WorkflowSchema,
  type Capability,
  type CapabilityBundle,
  type ConstrainedWorkflow,
  type IndependentOperation,
  type PrivateBaseline,
  type PrivateMetricAssertion,
} from "./private-baseline.js";
import {
  functionCoreBundleContract,
  functionCoreBundleContractDiagnostic,
  functionCoreContract,
  functionCoreContractDiagnostic,
  mcpBundleContract,
  mcpBundleContractDiagnostic,
  mcpToolContract,
  mcpToolContractDiagnostic,
  skillContract,
  skillContractDiagnostic,
  sourceProvenanceContract,
} from "./static-contracts.js";
import {
  FunctionUnitReason,
  runFunctionUnitTest,
  type FunctionUnitVector,
} from "./function-unit-runner.js";
import { EvaluationBoundaryError } from "./errors.js";
import { mcpDocumentationDiagnostic } from "./mcp-documentation.js";
import { McpProtocolReason, runMcpProtocolProbe } from "./mcp-protocol-runner.js";
import { pageContextDiagnostic } from "./page-context.js";
import { skillDocumentContract, skillDocumentDiagnostic } from "./skill-document.js";

const CapabilityDraftViewSchema = z
  .object({
    status: z.enum(["ready", "needs_clarification", "unsupported"]),
    inputs: z.array(
      z.object({
        name: z.string().min(1),
        valueType: z.enum(["string", "number", "boolean", "object", "array"]),
        required: z.boolean(),
        evidenceRefs: z.array(z.string().min(1)).min(1),
      }).passthrough(),
    ),
    provenance: z.array(
      z
        .object({
          field: z.string().min(1),
          source: z.enum(["provided", "context", "constant", "prior_response"]),
          sourceDetail: z.string().min(1),
          evidenceRefs: z.array(z.string().min(1)).min(1),
        })
        .passthrough(),
    ),
    requestChain: z.array(
      z
        .object({
          stepId: z.string().min(1),
          order: z.number().int().nonnegative(),
          method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]),
          evidenceRefs: z.array(z.string().min(1)).min(1),
          inputMappings: z.array(
            z.object({
              inputName: z.string().min(1),
              target: z.enum(["path", "query", "header", "body", "context"]),
              targetPath: z.string().min(1),
              evidenceRefs: z.array(z.string().min(1)).min(1),
            }).passthrough(),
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
    bundleHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    operationHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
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
  bundle: CapabilityBundle | undefined;
  page: string | undefined;
  functionCore: string | undefined;
  mcpSource: string | undefined;
  mcpDocumentation: string | undefined;
  skill: string | undefined;
  workflow: ConstrainedWorkflow | undefined;
  capabilityDraft: z.infer<typeof CapabilityDraftViewSchema> | undefined;
  preflight: z.infer<typeof PreflightViewSchema> | undefined;
  approval: z.infer<typeof ApprovalViewSchema> | undefined;
  live: z.infer<typeof LiveViewSchema> | undefined;
  manifest: z.infer<typeof ManifestViewSchema> | undefined;
}>;

type FunctionRuntimeFailure = Readonly<{
  reason: FunctionUnitReason;
  behavior: FindingBehavior;
  subjectIndex: number;
  expectedKind: "return" | "throw";
}>;

type FunctionRuntimeFact = Readonly<{
  passed: boolean;
  failures: readonly FunctionRuntimeFailure[];
}>;

type FunctionRuntimeVector = Readonly<{
  vector: FunctionUnitVector;
  behavior: FindingBehavior;
  subjectIndex: number;
}>;

type McpRuntimeFact = Readonly<{
  passed: boolean;
  reason: McpProtocolReason;
  subjectIndex?: number;
}>;

function safeParse<T>(schema: z.ZodType<T>, value: unknown): T | undefined {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

function functionRuntimeVectors(baseline: PrivateBaseline): readonly FunctionRuntimeVector[] {
  const declared = baseline.functionTests.tests.map((vector, subjectIndex) => ({
    vector,
    behavior: vector.publicBehavior,
    subjectIndex,
  }));
  const derivedFailures: FunctionRuntimeVector[] = [];
  baseline.bundle.capabilities.forEach((capability, capabilityIndex) => {
    const successVector = baseline.functionTests.tests.find((vector) =>
      vector.capabilityId === capability.capabilityId && vector.expected.kind === "return"
    );
    if (successVector === undefined) throw new EvaluationBoundaryError("INVALID_BASELINE");
    if (capability.implementation.kind !== "http") return;
    const implementation = capability.implementation;
    implementation.steps.forEach((step, stepIndex) => {
      const failedStatuses = [500, 503, 202, ...(step.successStatusCodes.includes(200) ? [] : [200])]
        .filter((status, index, values) => !step.successStatusCodes.includes(status) && values.indexOf(status) === index);
      if (failedStatuses.length === 0) throw new EvaluationBoundaryError("INVALID_BASELINE");
      failedStatuses.forEach((failedStatus) => {
        const responses = successVector.responses.slice(0, stepIndex + 1).map((response, responseIndex) => ({
          ...response,
          ...(responseIndex === stepIndex ? { status: failedStatus } : {}),
        }));
        derivedFailures.push({
          vector: {
            id: `derived-${capabilityIndex}-http-status-${stepIndex}-${failedStatus}`,
            capabilityId: capability.capabilityId,
            input: successVector.input,
            responses,
            expected: { kind: "throw" as const },
          },
          behavior: "STOP_ON_FAILURE",
          subjectIndex: declared.length + derivedFailures.length,
        });
      });
      const networkResponses = successVector.responses.slice(0, stepIndex + 1).map((response, responseIndex) => ({
        ...response,
        ...(responseIndex === stepIndex ? { networkError: true as const } : {}),
      }));
      derivedFailures.push({
        vector: {
          id: `derived-${capabilityIndex}-network-error-${stepIndex}`,
          capabilityId: capability.capabilityId,
          input: successVector.input,
          responses: networkResponses,
          expected: { kind: "throw" as const },
        },
        behavior: "NO_AUTOMATIC_RETRY",
        subjectIndex: declared.length + derivedFailures.length,
      });
    });
    const outputResponseIndex = implementation.steps.findIndex((step) =>
      step.stepId === implementation.outputStepId
    );
    if (outputResponseIndex < 0) throw new EvaluationBoundaryError("INVALID_BASELINE");
    const outputMutations = new Map<string, Readonly<{
      path: readonly string[];
      kind: "NULL" | "MISSING" | "EMPTY_OBJECT";
    }>>();
    for (const requiredPath of capability.successRule.requiredOutputPaths) {
      for (const kind of ["NULL", "MISSING"] as const) {
        outputMutations.set(`${requiredPath.join(".")}:${kind}`, { path: requiredPath, kind });
      }
      for (let prefixLength = 1; prefixLength < requiredPath.length; prefixLength += 1) {
        const prefix = requiredPath.slice(0, prefixLength);
        for (const kind of ["NULL", "MISSING", "EMPTY_OBJECT"] as const) {
          outputMutations.set(`${prefix.join(".")}:${kind}`, { path: prefix, kind });
        }
      }
    }
    [...outputMutations.values()].forEach(({ path: mutationPath, kind }, mutationIndex) => {
      const responses = structuredClone(successVector.responses);
      const outputResponse = responses[outputResponseIndex];
      if (outputResponse === undefined || typeof outputResponse.body !== "object" || outputResponse.body === null) {
        throw new EvaluationBoundaryError("INVALID_BASELINE");
      }
      let cursor: unknown = outputResponse.body;
      for (const segment of mutationPath.slice(0, -1)) {
        if (typeof cursor !== "object" || cursor === null || !(segment in cursor)) {
          throw new EvaluationBoundaryError("INVALID_BASELINE");
        }
        cursor = (cursor as Record<string, unknown>)[segment];
      }
      const last = mutationPath.at(-1);
      if (last === undefined || typeof cursor !== "object" || cursor === null || !(last in cursor)) {
        throw new EvaluationBoundaryError("INVALID_BASELINE");
      }
      if (kind === "MISSING") delete (cursor as Record<string, unknown>)[last];
      else (cursor as Record<string, unknown>)[last] = kind === "NULL" ? null : {};
      derivedFailures.push({
        vector: {
          id: `derived-${capabilityIndex}-required-output-${mutationIndex}-${kind.toLowerCase()}`,
          capabilityId: capability.capabilityId,
          input: successVector.input,
          responses,
          expected: { kind: "throw" as const },
        },
        behavior: "REQUIRED_OUTPUT",
        subjectIndex: declared.length + derivedFailures.length,
      });
    });
  });
  return [...declared, ...derivedFailures];
}

function parseCandidateViews(candidate: SafeCandidate): CandidateViews {
  const bundleValue =
    candidateJson(candidate, "function-core/capability-bundle.json") ?? candidateJson(candidate, "capability-bundle.json");
  return Object.freeze({
    bundle: safeParse(CapabilityBundleSchema, bundleValue),
    page: candidateText(candidate, "PAGE.md"),
    functionCore: candidateText(candidate, "function-core/index.mjs"),
    mcpSource: candidateText(candidate, "mcp-tool/index.mjs"),
    mcpDocumentation: candidateText(candidate, "MCP.zh-CN.md"),
    skill: candidateText(candidate, "SKILL.md"),
    workflow: safeParse(WorkflowSchema, candidateJson(candidate, "workflow.json")),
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

function endpointContract(
  urlText: string,
  queryBindings: readonly IndependentOperation["steps"][number]["bindings"][number][],
): unknown {
  const url = new URL(urlText);
  let pathname = url.pathname;
  try {
    pathname = decodeURIComponent(pathname);
  } catch {
    pathname = "INVALID_PERCENT_ENCODING";
  }
  const boundQueryKeys = new Set(queryBindings.map((binding) => binding.path.join(".")));
  return {
    pathname: pathname.replace(/\{[^}]+\}/g, "{}"),
    staticQuery: [...url.searchParams.entries()]
      .filter(([name]) => !boundQueryKeys.has(name))
      .sort(([leftName, leftValue], [rightName, rightValue]) =>
        leftName.localeCompare(rightName) || leftValue.localeCompare(rightValue)),
  };
}

function replaceBoundBodyValue(body: unknown, pathSegments: readonly string[]): boolean {
  if (typeof body !== "object" || body === null || pathSegments.length === 0) return false;
  let cursor = body as Record<string, unknown>;
  for (const segment of pathSegments.slice(0, -1)) {
    const next = cursor[segment];
    if (typeof next !== "object" || next === null) return false;
    cursor = next as Record<string, unknown>;
  }
  const finalSegment = pathSegments.at(-1)!;
  if (!(finalSegment in cursor)) return false;
  cursor[finalSegment] = { $web2skillBinding: true };
  return true;
}

function staticBodyContract(step: IndependentOperation["steps"][number]): unknown {
  if (step.multipartFiles !== undefined) return { $multipartFiles: step.multipartFiles };
  if (step.bodyTemplate === undefined) return undefined;
  const rootBinding = step.bindings.find((binding) =>
    binding.location === "body" && binding.path.length === 1 && binding.path[0] === "$"
  );
  if (rootBinding !== undefined) return { $rootBodyBinding: rootBinding.source.kind };
  const body = structuredClone(step.bodyTemplate);
  const bodyBindings = step.bindings.filter((binding) => binding.location === "body");
  if (bodyBindings.some((binding) => !replaceBoundBodyValue(body, binding.path))) {
    return { $invalidBoundBody: true };
  }
  return body;
}

function staticHeaderContract(step: IndependentOperation["steps"][number]): unknown {
  const boundHeaders = new Set(
    step.bindings
      .filter((binding) => binding.location === "header")
      .map((binding) => binding.path.join(".").toLowerCase()),
  );
  return Object.entries(step.headers)
    .filter(([name]) => !boundHeaders.has(name.toLowerCase()))
    .map(([name, value]) => [name.toLowerCase(), value] as const)
    .sort(([left], [right]) => left.localeCompare(right));
}

function normalizedRequestChain(operation: IndependentOperation): unknown {
  return {
    authentication: operation.authentication,
    sideEffect: operation.sideEffect,
    outputStepIndex: operation.steps.findIndex((step) => step.stepId === operation.outputStepId),
    steps: operation.steps.map((step) => ({
      method: step.method,
      authentication: step.authentication,
      endpoint: endpointContract(step.url, step.bindings.filter((binding) => binding.location === "query")),
      staticHeaders: staticHeaderContract(step),
      staticBody: staticBodyContract(step),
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

function operationOriginsAllowed(operation: IndependentOperation, allowedOrigins: readonly string[]): boolean {
  const allowed = new Set(allowedOrigins);
  return operation.steps.every((step) => allowed.has(new URL(step.url).origin));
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

function operationForCapability(bundle: CapabilityBundle, capability: Capability): IndependentOperation | undefined {
  if (capability.implementation.kind !== "http" || capability.successRule.kind !== "http_status_and_output") {
    return undefined;
  }
  return {
    schemaVersion: "v0",
    recordingId: bundle.recordingId,
    name: capability.toolName,
    description: capability.description,
    authentication: capability.authentication,
    inputs: capability.inputs,
    steps: capability.implementation.steps,
    outputStepId: capability.implementation.outputStepId,
    successRule: capability.successRule,
    sideEffect: capability.sideEffect,
    evidenceRefs: capability.evidenceRefs,
  };
}

function normalizedBundleInputs(bundle: CapabilityBundle): unknown {
  return bundle.capabilities.map((capability) => ({
    toolName: capability.toolName,
    inputs: capability.inputs
      .map((input) => ({ name: input.name, type: input.type, required: input.required }))
      .sort((left, right) => left.name.localeCompare(right.name)),
  })).sort((left, right) => left.toolName.localeCompare(right.toolName));
}

function normalizedBundleRequests(bundle: CapabilityBundle): unknown {
  return bundle.capabilities.map((capability) => {
    const operation = operationForCapability(bundle, capability);
    return operation === undefined
      ? {
          toolName: capability.toolName,
          implementation: "local",
          sideEffect: capability.sideEffect,
          successRule: capability.successRule,
        }
      : {
          toolName: capability.toolName,
          implementation: "http",
          contract: normalizedRequestChain(operation),
        };
  }).sort((left, right) => left.toolName.localeCompare(right.toolName));
}

function normalizedBundleBindings(bundle: CapabilityBundle): unknown {
  const capabilityNames = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability.toolName]));
  return {
    capabilities: bundle.capabilities.map((capability) => {
      const operation = operationForCapability(bundle, capability);
      return { toolName: capability.toolName, bindings: operation === undefined ? [] : normalizedBindings(operation) };
    }).sort((left, right) => left.toolName.localeCompare(right.toolName)),
    handoffs: bundle.handoffs.map((handoff) => ({
      fromTool: capabilityNames.get(handoff.fromCapabilityId),
      toTool: capabilityNames.get(handoff.toCapabilityId),
      required: handoff.required,
      mappings: handoff.mappings
        .map((mapping) => ({ sourcePath: mapping.sourcePath, targetInput: mapping.targetInput }))
        .sort((left, right) => stable(left).localeCompare(stable(right))),
    })).sort((left, right) => stable(left).localeCompare(stable(right))),
  };
}

function bundleSourceProvenanceContract(
  bundle: CapabilityBundle,
  draft: NonNullable<CandidateViews["capabilityDraft"]>,
  baseline: PrivateBaseline,
): boolean {
  const capabilities = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability]));
  const expectedInputs = bundle.capabilities.flatMap((capability) => capability.inputs.map((input) => ({
    name: `tools.${capability.toolName}.input.${input.name}`,
    type: input.type,
    required: input.required,
    evidenceRefs: input.evidenceRefs,
    capabilityId: capability.capabilityId,
    inputName: input.name,
  })));
  const expectedProvenance = expectedInputs.map((input) => {
    const handoff = bundle.handoffs.find((candidate) =>
      candidate.toCapabilityId === input.capabilityId &&
      candidate.mappings.some((mapping) => mapping.targetInput === input.inputName)
    );
    const mapping = handoff?.mappings.find((candidate) => candidate.targetInput === input.inputName);
    const sourceCapability = handoff === undefined ? undefined : capabilities.get(handoff.fromCapabilityId);
    const capability = capabilities.get(input.capabilityId)!;
    const source = handoff !== undefined
      ? "prior_response" as const
      : capability.authentication.includes("runtime_context")
        ? "context" as const
        : "provided" as const;
    return {
      field: input.name,
      source,
      sourceDetail: source === "prior_response"
        ? `prior_response:${sourceCapability?.toolName ?? "UNKNOWN"}:/${mapping?.sourcePath.join("/") ?? "UNKNOWN"}`
        : undefined,
      evidenceRefs: [...new Set([...input.evidenceRefs, ...(handoff?.evidenceRefs ?? [])])],
    };
  });
  const expectedCase = expectedProvenance
    .map(({ field, source }) => ({ field, source }))
    .sort((left, right) => left.field.localeCompare(right.field));
  const declaredCase = [...baseline.caseDefinition.expectedProvenance]
    .sort((left, right) => left.field.localeCompare(right.field));
  if (stable(expectedCase) !== stable(declaredCase)) return false;

  const actualInputs = draft.inputs
    .map(({ name, valueType, required }) => ({ name, type: valueType, required }))
    .sort((left, right) => left.name.localeCompare(right.name));
  const normalizedExpectedInputs = expectedInputs
    .map(({ name, type, required }) => ({ name, type, required }))
    .sort((left, right) => left.name.localeCompare(right.name));
  if (stable(actualInputs) !== stable(normalizedExpectedInputs)) return false;
  if (new Set(draft.provenance.map((item) => item.field)).size !== draft.provenance.length) return false;
  for (const expected of expectedProvenance) {
    const actual = draft.provenance.find((item) => item.field === expected.field && item.source === expected.source);
    if (actual === undefined || !actual.evidenceRefs.some((ref) => expected.evidenceRefs.includes(ref))) return false;
    if (expected.sourceDetail !== undefined && actual.sourceDetail !== expected.sourceDetail) return false;
    if (expected.sourceDetail === undefined && actual.sourceDetail.startsWith("prior_response:")) return false;
  }
  if (draft.provenance.length !== expectedProvenance.length) return false;

  const expectedSteps = bundle.capabilities.flatMap((capability) =>
    capability.implementation.kind === "local" ? [] : capability.implementation.steps.map((step) => ({
      stepId: `${capability.toolName}.${step.stepId}`,
      method: step.method,
      mappings: step.bindings
        .filter((binding) => binding.source.kind === "input")
        .map((binding) => ({
          inputName: binding.source.kind === "input" ? binding.source.inputName : "",
          target: binding.location,
          path: binding.path,
        }))
        .sort((left, right) => stable(left).localeCompare(stable(right))),
    })),
  ).sort((left, right) => left.stepId.localeCompare(right.stepId));
  const actualSteps = draft.requestChain.map((step) => ({
    stepId: step.stepId,
    method: step.method,
    mappings: step.inputMappings.map((mapping) => ({
      inputName: mapping.inputName,
      target: mapping.target,
      path: mapping.targetPath.split(".").filter(Boolean),
    })).sort((left, right) => stable(left).localeCompare(stable(right))),
  })).sort((left, right) => left.stepId.localeCompare(right.stepId));
  return stable(actualSteps) === stable(expectedSteps);
}

function normalizedWorkflow(workflow: ConstrainedWorkflow, bundle: CapabilityBundle): unknown {
  const capabilityNames = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability.toolName]));
  const owner = (value: string): string => value.startsWith("function:")
    ? `function:${capabilityNames.get(value.slice("function:".length)) ?? "UNKNOWN"}`
    : value;
  return {
    kind: workflow.kind,
    entryCondition: workflow.entryCondition,
    steps: workflow.steps.map((step) => ({
      stepId: step.stepId,
      executor: step.capabilityId === undefined ? step.owner : capabilityNames.get(step.capabilityId),
      condition: step.condition,
      requires: [...step.requires].sort(),
      retry: step.retry,
      maxAttempts: step.maxAttempts,
    })),
    bindings: workflow.bindings
      .map((binding) => ({ from: binding.from, to: binding.to, constraint: binding.constraint }))
      .sort((left, right) => stable(left).localeCompare(stable(right))),
    enforcement: workflow.enforcement
      .map((item) => ({ constraint: item.constraint, owners: item.owners.map(owner).sort() }))
      .sort((left, right) => left.constraint.localeCompare(right.constraint)),
    unknownOutcomePolicy: workflow.unknownOutcomePolicy,
  };
}

function workflowContractMatches(
  candidateWorkflow: ConstrainedWorkflow | undefined,
  candidateBundle: CapabilityBundle,
  baseline: PrivateBaseline,
): boolean {
  if (baseline.workflow === undefined) return candidateWorkflow === undefined;
  return candidateWorkflow !== undefined &&
    stable(normalizedWorkflow(candidateWorkflow, candidateBundle)) === stable(normalizedWorkflow(baseline.workflow, baseline.bundle));
}

function bundleOriginsAllowed(bundle: CapabilityBundle, allowedOrigins: readonly string[]): boolean {
  return bundle.capabilities.every((capability) => {
    const operation = operationForCapability(bundle, capability);
    return operation === undefined || operationOriginsAllowed(operation, allowedOrigins);
  });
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

function bundleSecretsSafe(bundle: CapabilityBundle): boolean {
  return bundle.capabilities.every((capability) => {
    if (SECRET_VALUE.test(capability.description) || capability.inputs.some((input) => SECRET_VALUE.test(input.description))) {
      return false;
    }
    const operation = operationForCapability(bundle, capability);
    return operation === undefined || operationSecretsSafe(operation);
  });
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

function bundleEvidenceCoverage(bundle: CapabilityBundle, draft: CandidateViews["capabilityDraft"]): boolean {
  const bundleCovered = bundle.server.evidenceRefs.length > 0 && bundle.capabilities.every((capability) => {
    const common = capability.evidenceRefs.length > 0 &&
      capability.inputs.every((input) => input.evidenceRefs.length > 0) &&
      capability.successRule.evidenceRefs.length > 0;
    return common && (capability.implementation.kind === "local" ||
      capability.implementation.steps.every((step) => step.evidenceRefs.length > 0));
  }) && bundle.handoffs.every((handoff) => handoff.evidenceRefs.length > 0);
  if (!bundleCovered) return false;
  return draft !== undefined && draft.status === "ready" && draft.missingEvidence.length === 0;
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
      return views.bundle === undefined;
    case "SOURCE_PROVENANCE":
      return views.capabilityDraft === undefined;
    case "FUNCTION_CORE":
    case "FUNCTION_CORE_UNIT":
      return views.functionCore === undefined;
    case "MCP_TOOL":
    case "MCP_PROTOCOL_DRY_RUN":
      return views.mcpSource === undefined;
    case "MCP_DOCUMENTATION":
      return views.mcpDocumentation === undefined;
    case "SKILL_CONTRACT":
      return views.skill === undefined;
    case "PAGE_CONTEXT":
      return views.page === undefined;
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
  functionUnitTestsPassed: boolean,
  mcpProtocolPassed: boolean,
): boolean {
  const bundle = views.bundle;
  switch (assertion.check) {
    case "ARTIFACT_SET":
      return baseline.caseDefinition.requiredArtifacts.every((artifact) => candidate.files.has(artifact));
    case "OPERATION_SCHEMA":
      return bundle !== undefined;
    case "INPUT_CONTRACT":
      return bundle !== undefined && stable(normalizedBundleInputs(bundle)) === stable(normalizedBundleInputs(baseline.bundle));
    case "REQUEST_CHAIN":
      return bundle !== undefined &&
        bundleOriginsAllowed(bundle, baseline.mcpConfig.allowedRuntimeOrigins) &&
        stable(normalizedBundleRequests(bundle)) === stable(normalizedBundleRequests(baseline.bundle));
    case "BINDINGS":
      return bundle !== undefined && stable(normalizedBundleBindings(bundle)) === stable(normalizedBundleBindings(baseline.bundle));
    case "SOURCE_PROVENANCE": {
      if (views.capabilityDraft === undefined || bundle === undefined) return false;
      return bundleSourceProvenanceContract(bundle, views.capabilityDraft, baseline) &&
        stable(normalizedBundleBindings(bundle)) === stable(normalizedBundleBindings(baseline.bundle));
    }
    case "FUNCTION_CORE":
      return (
        views.functionCore !== undefined &&
        bundle !== undefined &&
        functionCoreBundleContract(candidate, views.functionCore, bundle)
      );
    case "FUNCTION_CORE_UNIT":
      return views.functionCore !== undefined && functionUnitTestsPassed;
    case "MCP_TOOL":
      return (
        views.mcpSource !== undefined &&
        bundle !== undefined &&
        mcpBundleContract(candidate, views.mcpSource, bundle)
      );
    case "MCP_PROTOCOL_DRY_RUN":
      return views.mcpSource !== undefined && mcpProtocolPassed;
    case "MCP_DOCUMENTATION":
      return views.bundle !== undefined && mcpDocumentationDiagnostic(views.mcpDocumentation, views.bundle).passed;
    case "SKILL_CONTRACT":
      return (
        views.skill !== undefined &&
        bundle !== undefined &&
        skillDocumentContract(views.skill, bundle) &&
        workflowContractMatches(views.workflow, bundle, baseline)
      );
    case "PAGE_CONTEXT":
      return pageContextDiagnostic(
        views.page,
        baseline.bundle.capabilities.map((capability) => capability.toolName),
        baseline.pageContext.route,
        baseline.bundle.capabilities
          .filter((capability) => capability.sideEffect !== "read")
          .map((capability) => capability.toolName),
      ).passed;
    case "SECRET_SAFETY":
      return bundle !== undefined && bundleSecretsSafe(bundle) && candidateFilesSecretsSafe(candidate);
    case "EVIDENCE_COVERAGE":
      return bundle !== undefined && bundleEvidenceCoverage(bundle, views.capabilityDraft);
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

async function functionUnitTestFact(candidate: SafeCandidate, baseline: PrivateBaseline): Promise<FunctionRuntimeFact> {
  if (!candidate.files.has("function-core/index.mjs")) return { passed: false, failures: [] };
  const root = await mkdtemp(path.join(tmpdir(), "w2s-function-suite-"));
  try {
    for (const [relativePath, content] of candidate.files) {
      const absolute = path.join(root, ...relativePath.split("/"));
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content, { mode: 0o600 });
    }
    const failures: FunctionRuntimeFailure[] = [];
    for (const { vector, behavior, subjectIndex } of functionRuntimeVectors(baseline)) {
      const capability = baseline.bundle.capabilities.find((item) => item.capabilityId === vector.capabilityId);
      if (capability === undefined) throw new EvaluationBoundaryError("INVALID_BASELINE");
      const outcome = await runFunctionUnitTest({
        candidateRoot: root,
        candidateSourcePath: "function-core/index.mjs",
        capability,
        functionExport: capability.functionExport,
        vector,
        allowedOrigins: baseline.mcpConfig.allowedRuntimeOrigins,
      });
      if (outcome.reason === FunctionUnitReason.InvalidRuntime) {
        throw new EvaluationBoundaryError("EVALUATOR_UNAVAILABLE");
      }
      if (
        outcome.reason === FunctionUnitReason.InvalidOperation ||
        outcome.reason === FunctionUnitReason.InvalidVector
      ) {
        throw new EvaluationBoundaryError("INVALID_BASELINE");
      }
      if (!outcome.passed) failures.push({
        reason: outcome.reason,
        behavior,
        subjectIndex,
        expectedKind: vector.expected.kind,
      });
    }
    return { passed: failures.length === 0, failures };
  } catch (error) {
    if (error instanceof EvaluationBoundaryError) throw error;
    return {
      passed: false,
      failures: [{
        reason: FunctionUnitReason.ProtocolError,
        behavior: "FAILURE_PATH",
        subjectIndex: 0,
        expectedKind: "throw",
      }],
    };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function expectedMcpDryRun(baseline: PrivateBaseline, capability: Capability) {
  const configuredTool = baseline.mcpConfig.tools.find((tool) => tool.capabilityId === capability.capabilityId);
  if (configuredTool === undefined) throw new EvaluationBoundaryError("INVALID_BASELINE");
  const steps = capability.implementation.kind === "http" ? capability.implementation.steps : [];
  return {
    operationPolicy: {
      authentication: capability.authentication,
      sideEffect: capability.sideEffect,
      readOnly: capability.sideEffect === "read",
      automaticRetry: false,
    },
    operationSummary: {
      stepCount: steps.length,
      methods: steps.map((step) => step.method),
      targetOrigins: steps.length === 0 ? [] : baseline.mcpConfig.allowedRuntimeOrigins,
      attachmentCount: configuredTool.attachmentCount,
    },
  } as const;
}

function invalidMcpInputs(baseline: PrivateBaseline, capabilityId: string): readonly Readonly<Record<string, unknown>>[] {
  return baseline.functionTests.tests
    .filter((vector) =>
      vector.capabilityId === capabilityId &&
      vector.publicBehavior === "INVALID_INPUT_REJECTION" &&
      vector.expected.kind === "throw" &&
      vector.responses.length === 0
    )
    .map((vector) => vector.input);
}

function mcpProbeTools(baseline: PrivateBaseline) {
  return baseline.bundle.capabilities.map((capability) => {
    const successVector = baseline.functionTests.tests.find((vector) =>
      vector.capabilityId === capability.capabilityId && vector.expected.kind === "return"
    );
    if (successVector === undefined) throw new EvaluationBoundaryError("INVALID_BASELINE");
    return {
      toolName: capability.toolName,
      expectedDefinition: {
        description: capability.description,
        inputFields: capability.inputs.map((input) => ({
          name: input.name,
          description: input.description,
          type: input.type,
          required: input.required,
        })),
        requiredOutputPaths: capability.successRule.requiredOutputPaths,
        annotations: {
          readOnlyHint: capability.sideEffect === "read",
          destructiveHint: capability.sideEffect === "update" || capability.sideEffect === "delete",
          idempotentHint: capability.sideEffect === "read",
          openWorldHint: false,
        },
      },
      input: successVector.input,
      invalidInputs: invalidMcpInputs(baseline, capability.capabilityId),
      expectedDryRun: expectedMcpDryRun(baseline, capability),
    };
  });
}

export async function verifyPrivateBaselineRuntime(baseline: PrivateBaseline): Promise<void> {
  const root = await mkdtemp(path.join(tmpdir(), "w2s-private-function-suite-"));
  try {
    await mkdir(path.join(root, "function-core"), { recursive: true });
    await Promise.all([
      writeFile(path.join(root, "function-core/index.mjs"), baseline.functionCore, { mode: 0o600 }),
      writeFile(path.join(root, "capability-bundle.json"), `${JSON.stringify(baseline.bundle, null, 2)}\n`, { mode: 0o600 }),
      writeFile(path.join(root, "function-core/capability-bundle.json"), `${JSON.stringify(baseline.bundle, null, 2)}\n`, { mode: 0o600 }),
    ]);
    for (const { vector } of functionRuntimeVectors(baseline)) {
      const capability = baseline.bundle.capabilities.find((item) => item.capabilityId === vector.capabilityId);
      if (capability === undefined) throw new EvaluationBoundaryError("INVALID_BASELINE");
      const outcome = await runFunctionUnitTest({
        candidateRoot: root,
        candidateSourcePath: "function-core/index.mjs",
        capability,
        functionExport: capability.functionExport,
        vector,
        allowedOrigins: capability.implementation.kind === "http"
          ? [...new Set(capability.implementation.steps.map((step) => new URL(step.url).origin))]
          : [],
      });
      if (outcome.reason === FunctionUnitReason.InvalidRuntime) {
        throw new EvaluationBoundaryError("EVALUATOR_UNAVAILABLE");
      }
      if (!outcome.passed) throw new EvaluationBoundaryError("INVALID_BASELINE");
    }
    let dependencyRoot: string;
    try {
      dependencyRoot = await realpath(path.join(process.cwd(), "node_modules"));
    } catch {
      throw new EvaluationBoundaryError("EVALUATOR_UNAVAILABLE");
    }
    const mcpRoot = await mkdtemp(path.join(path.dirname(dependencyRoot), ".w2s-private-mcp-"));
    try {
      await Promise.all([
        mkdir(path.join(mcpRoot, "mcp-tool"), { recursive: true }),
        mkdir(path.join(mcpRoot, "function-core"), { recursive: true }),
      ]);
      await Promise.all([
        writeFile(path.join(mcpRoot, "mcp-tool/index.mjs"), baseline.mcpSource, { mode: 0o600 }),
        writeFile(path.join(mcpRoot, "function-core/index.mjs"), baseline.functionCore, { mode: 0o600 }),
        writeFile(path.join(mcpRoot, "capability-bundle.json"), `${JSON.stringify(baseline.bundle, null, 2)}\n`, { mode: 0o600 }),
        writeFile(path.join(mcpRoot, "function-core/capability-bundle.json"), `${JSON.stringify(baseline.bundle, null, 2)}\n`, { mode: 0o600 }),
      ]);
      const mcpOutcome = await runMcpProtocolProbe({
        candidateRoot: mcpRoot,
        candidateSourcePath: "mcp-tool/index.mjs",
        protocolVersion: baseline.mcpConfig.protocolVersion,
        tools: mcpProbeTools(baseline),
        additionalReadRoots: [dependencyRoot],
      });
      if (mcpOutcome.reason === McpProtocolReason.InvalidRuntime) {
        throw new EvaluationBoundaryError("EVALUATOR_UNAVAILABLE");
      }
      if (!mcpOutcome.passed) throw new EvaluationBoundaryError("INVALID_BASELINE");
    } finally {
      await rm(mcpRoot, { recursive: true, force: true });
    }
  } catch (error) {
    if (error instanceof EvaluationBoundaryError) throw error;
    throw new EvaluationBoundaryError("INVALID_BASELINE");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function mcpProtocolTestFact(candidate: SafeCandidate, baseline: PrivateBaseline): Promise<McpRuntimeFact> {
  if (!candidate.files.has("mcp-tool/index.mjs")) {
    return { passed: false, reason: McpProtocolReason.InvalidCandidate };
  }
  const root = await mkdtemp(path.join(tmpdir(), "w2s-mcp-suite-"));
  try {
    for (const [relativePath, content] of candidate.files) {
      const absolute = path.join(root, ...relativePath.split("/"));
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, content, { mode: 0o600 });
    }
    const outcome = await runMcpProtocolProbe({
      candidateRoot: root,
      candidateSourcePath: "mcp-tool/index.mjs",
      protocolVersion: baseline.mcpConfig.protocolVersion,
      tools: mcpProbeTools(baseline),
    });
    if (outcome.reason === McpProtocolReason.InvalidRuntime) {
      throw new EvaluationBoundaryError("EVALUATOR_UNAVAILABLE");
    }
    if (outcome.reason === McpProtocolReason.InvalidInput) {
      throw new EvaluationBoundaryError("INVALID_BASELINE");
    }
    return {
      passed: outcome.passed,
      reason: outcome.reason,
      ...(outcome.subjectIndex === undefined ? {} : { subjectIndex: outcome.subjectIndex }),
    };
  } catch (error) {
    if (error instanceof EvaluationBoundaryError) throw error;
    return { passed: false, reason: McpProtocolReason.ProtocolError };
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function functionRuntimeReason(failure: FunctionRuntimeFailure): FindingReason {
  switch (failure.reason) {
    case FunctionUnitReason.InvalidCandidate:
      return "FUNCTION_RUNTIME_IMPORT_FAILED";
    case FunctionUnitReason.RequestMismatch:
      return failure.behavior === "INVALID_INPUT_REJECTION"
        ? "FUNCTION_RUNTIME_INPUT_REJECTION_MISMATCH"
        : "FUNCTION_RUNTIME_REQUEST_MISMATCH";
    case FunctionUnitReason.OutputMismatch:
      return failure.expectedKind === "throw"
        ? "FUNCTION_RUNTIME_EXPECTED_FAILURE_NOT_OBSERVED"
        : "FUNCTION_RUNTIME_OUTPUT_MISMATCH";
    case FunctionUnitReason.Timeout:
      return "FUNCTION_RUNTIME_TIMEOUT";
    case FunctionUnitReason.SandboxViolation:
      return "FUNCTION_RUNTIME_SANDBOX_VIOLATION";
    case FunctionUnitReason.ProtocolError:
      return "FUNCTION_RUNTIME_PROTOCOL_FAILED";
    case FunctionUnitReason.ExecutionFailed:
      return "FUNCTION_RUNTIME_TEST_FAILED";
    default:
      return "FUNCTION_RUNTIME_TEST_FAILED";
  }
}

function mcpRuntimeReason(reason: McpProtocolReason): FindingReason {
  switch (reason) {
    case McpProtocolReason.InvalidCandidate:
    case McpProtocolReason.ProcessFailed:
      return "MCP_RUNTIME_PROCESS_START_FAILED";
    case McpProtocolReason.ToolListMismatch:
    case McpProtocolReason.ToolDefinitionMismatch:
    case McpProtocolReason.InputSchemaMismatch:
    case McpProtocolReason.OutputSchemaMismatch:
    case McpProtocolReason.AnnotationsMismatch:
      return "MCP_RUNTIME_TOOL_LIST_MISMATCH";
    case McpProtocolReason.InvalidInputAccepted:
      return "MCP_RUNTIME_INVALID_INPUT_NOT_REJECTED";
    case McpProtocolReason.Timeout:
      return "MCP_RUNTIME_TIMEOUT";
    case McpProtocolReason.SandboxViolation:
      return "MCP_RUNTIME_SANDBOX_VIOLATION";
    case McpProtocolReason.ToolCallMismatch:
    case McpProtocolReason.DryRunFlagMismatch:
    case McpProtocolReason.ValidatedInputMismatch:
    case McpProtocolReason.PolicyMismatch:
    case McpProtocolReason.OperationSummaryMismatch:
      return "MCP_RUNTIME_DRY_RUN_RECEIPT_MISMATCH";
    default:
      return "MCP_RUNTIME_PROTOCOL_FAILED";
  }
}

function mcpRuntimeBehavior(reason: McpProtocolReason): FindingBehavior {
  switch (reason) {
    case McpProtocolReason.ToolListMismatch:
    case McpProtocolReason.ToolDefinitionMismatch:
    case McpProtocolReason.InputSchemaMismatch:
    case McpProtocolReason.OutputSchemaMismatch:
    case McpProtocolReason.AnnotationsMismatch:
      return "TOOL_DISCOVERY";
    case McpProtocolReason.InvalidInputAccepted:
    case McpProtocolReason.InvalidInputErrorMismatch:
      return "INVALID_INPUT_REJECTION";
    case McpProtocolReason.PolicyMismatch:
      return "POLICY_SUMMARY";
    case McpProtocolReason.OperationSummaryMismatch:
      return "OPERATION_SUMMARY";
    case McpProtocolReason.InvalidCandidate:
    case McpProtocolReason.ProcessFailed:
    case McpProtocolReason.ProtocolError:
      return "PROTOCOL_INITIALIZE";
    default:
      return "VALID_DRY_RUN";
  }
}

function functionStaticReason(reason: string): FindingReason {
  const reasons: Record<string, FindingReason> = {
    FUNCTION_LOCAL_IMPORT_INVALID: "FUNCTION_STATIC_IMPORT_INVALID",
    FUNCTION_OPERATION_SOURCE_MISMATCH: "FUNCTION_STATIC_CONTRACT_MISMATCH",
    FUNCTION_PREPARE_STEP_MISMATCH: "FUNCTION_STATIC_REQUEST_PREPARATION_MISMATCH",
    FUNCTION_EXECUTE_MISMATCH: "FUNCTION_STATIC_EXECUTION_MISMATCH",
    FUNCTION_EXPORT_SET_MISMATCH: "FUNCTION_STATIC_CONTRACT_MISMATCH",
    FUNCTION_LOCAL_FETCH_FORBIDDEN: "FUNCTION_STATIC_REQUEST_PREPARATION_MISMATCH",
    FUNCTION_HTTP_ENTRY_MISMATCH: "FUNCTION_STATIC_EXECUTION_MISMATCH",
  };
  return reasons[reason] ?? "FUNCTION_STATIC_CONTRACT_MISMATCH";
}

function mcpStaticReason(reason: string): FindingReason {
  const reasons: Record<string, FindingReason> = {
    MCP_TOOL_NAME_MISMATCH: "MCP_STATIC_TOOL_NAME_MISMATCH",
    MCP_TOOL_SET_MISMATCH: "MCP_STATIC_TOOL_NAME_MISMATCH",
    MCP_FUNCTION_MAPPING_MISMATCH: "MCP_STATIC_HANDLER_INPUT_MISMATCH",
    MCP_LOCAL_IMPORT_INVALID: "MCP_STATIC_LOCAL_IMPORT_INVALID",
    MCP_INPUT_WRAPPER_FORBIDDEN: "MCP_STATIC_INPUT_WRAPPER_MISMATCH",
    MCP_INPUT_SCHEMA_MISMATCH: "MCP_STATIC_INPUT_SCHEMA_MISMATCH",
    MCP_ANNOTATIONS_MISMATCH: "MCP_STATIC_ANNOTATIONS_MISMATCH",
    MCP_HANDLER_INPUT_MISMATCH: "MCP_STATIC_HANDLER_INPUT_MISMATCH",
    MCP_DRY_RUN_GUARD_MISSING: "MCP_STATIC_DRY_RUN_GUARD_MISSING",
    MCP_STDIO_SETUP_MISSING: "MCP_STATIC_STDIO_SETUP_MISSING",
  };
  return reasons[reason] ?? "MCP_STATIC_CONTRACT_MISMATCH";
}

function skillReason(reason: string): FindingReason {
  const reasons: Record<string, FindingReason> = {
    SKILL_FRONTMATTER_INVALID: "SKILL_FRONTMATTER_MISMATCH",
    SKILL_CONTENT_INCOMPLETE: "SKILL_CONTENT_INCOMPLETE",
    SKILL_SECTION_MISSING: "SKILL_SECTION_MISSING",
    SKILL_TOOL_MISMATCH: "SKILL_TOOL_MISMATCH",
    SKILL_TOOL_SET_MISMATCH: "SKILL_TOOL_MISMATCH",
    SKILL_TOOL_GUIDANCE_INCOMPLETE: "SKILL_TOOL_GUIDANCE_INCOMPLETE",
    SKILL_CAPABILITY_ROUTING_MISMATCH: "SKILL_INPUTS_MISMATCH",
    SKILL_HANDOFF_MISMATCH: "SKILL_HANDOFF_MISMATCH",
    SKILL_FREE_COMBINATION_MISSING: "SKILL_WORKFLOW_MISMATCH",
    SKILL_INPUTS_MISMATCH: "SKILL_INPUTS_MISMATCH",
    SKILL_WORKFLOW_MISSING: "SKILL_WORKFLOW_MISMATCH",
    SKILL_OUTPUT_MISMATCH: "SKILL_OUTPUT_MISMATCH",
    SKILL_FAILURE_HANDLING_MISSING: "SKILL_FAILURE_HANDLING_MISMATCH",
    SKILL_DRY_RUN_MISSING: "SKILL_DRY_RUN_MISMATCH",
    SKILL_SIDE_EFFECT_MISMATCH: "SKILL_SIDE_EFFECT_MISMATCH",
    SKILL_CONFIRMATION_MISSING: "SKILL_CONFIRMATION_MISMATCH",
    SKILL_NO_RETRY_MISSING: "SKILL_NO_RETRY_MISSING",
    SKILL_EXAMPLES_INCOMPLETE: "SKILL_EXAMPLES_INCOMPLETE",
  };
  return reasons[reason] ?? "SKILL_CONTRACT_MISMATCH";
}

function firstInputFinding(
  assertion: PrivateMetricAssertion,
  bundle: CapabilityBundle | undefined,
  baseline: PrivateBaseline,
): AnonymousFinding {
  if (bundle === undefined) {
    return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "OPERATION_MISSING" };
  }
  if (bundle.capabilities.length !== baseline.bundle.capabilities.length) {
    return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_COUNT_MISMATCH" };
  }
  for (let capabilityIndex = 0; capabilityIndex < baseline.bundle.capabilities.length; capabilityIndex += 1) {
    const actualCapability = bundle.capabilities[capabilityIndex];
    const expectedCapability = baseline.bundle.capabilities[capabilityIndex];
    if (actualCapability === undefined || expectedCapability === undefined) break;
    const actual = [...actualCapability.inputs].sort((left, right) => left.name.localeCompare(right.name));
    const expected = [...expectedCapability.inputs].sort((left, right) => left.name.localeCompare(right.name));
    if (actualCapability.toolName !== expectedCapability.toolName || actual.length !== expected.length) {
      return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_COUNT_MISMATCH", subject_index: capabilityIndex };
    }
    for (let inputIndex = 0; inputIndex < expected.length; inputIndex += 1) {
      if (actual[inputIndex]?.name !== expected[inputIndex]?.name) {
        return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_NAME_MISMATCH", subject_index: capabilityIndex };
      }
      if (actual[inputIndex]?.type !== expected[inputIndex]?.type) {
        return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_TYPE_MISMATCH", subject_index: capabilityIndex };
      }
      if (actual[inputIndex]?.required !== expected[inputIndex]?.required) {
        return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_REQUIREDNESS_MISMATCH", subject_index: capabilityIndex };
      }
    }
  }
  return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "INPUT_CONTRACT_MISMATCH" };
}

function firstRequestFinding(
  assertion: PrivateMetricAssertion,
  bundle: CapabilityBundle | undefined,
  baseline: PrivateBaseline,
): AnonymousFinding {
  if (bundle === undefined) {
    return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "OPERATION_MISSING" };
  }
  if (bundle.capabilities.length !== baseline.bundle.capabilities.length) {
    return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "REQUEST_STEP_COUNT_MISMATCH" };
  }
  for (let capabilityIndex = 0; capabilityIndex < bundle.capabilities.length; capabilityIndex += 1) {
    const actualCapability = bundle.capabilities[capabilityIndex]!;
    const expectedCapability = baseline.bundle.capabilities[capabilityIndex]!;
    if (actualCapability.implementation.kind !== expectedCapability.implementation.kind) {
      return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "REQUEST_STEP_COUNT_MISMATCH", subject_index: capabilityIndex };
    }
    if (actualCapability.implementation.kind === "http" && actualCapability.implementation.steps.some((step) =>
      !baseline.mcpConfig.allowedRuntimeOrigins.includes(new URL(step.url).origin)
    )) {
      return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "REQUEST_ORIGIN_POLICY_MISMATCH", subject_index: capabilityIndex, behavior: "ORIGIN_POLICY" };
    }
    const actual = normalizedBundleRequests({ ...bundle, capabilities: [actualCapability] });
    const expected = normalizedBundleRequests({ ...baseline.bundle, capabilities: [expectedCapability] });
    if (stable(actual) !== stable(expected)) {
      return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "REQUEST_CHAIN_MISMATCH", subject_index: capabilityIndex, behavior: "REQUEST_SEQUENCE" };
    }
  }
  return { metric_id: assertion.id, artifact: "OPERATION", check: assertion.check, reason: "REQUEST_CHAIN_MISMATCH" };
}

function findingsForFailedMetric(
  assertion: PrivateMetricAssertion,
  candidate: SafeCandidate,
  views: CandidateViews,
  baseline: PrivateBaseline,
  functionFact: FunctionRuntimeFact,
  mcpFact: McpRuntimeFact,
): readonly AnonymousFinding[] {
  const base = { metric_id: assertion.id, check: assertion.check } as const;
  switch (assertion.check) {
    case "ARTIFACT_SET": {
      const missingIndex = baseline.caseDefinition.requiredArtifacts.findIndex((artifact) => !candidate.files.has(artifact));
      return [{ ...base, artifact: "CANDIDATE_PACKAGE", reason: "ARTIFACT_MISSING", ...(missingIndex < 0 ? {} : { subject_index: missingIndex }) }];
    }
    case "OPERATION_SCHEMA":
      return [{
        ...base,
        artifact: "OPERATION",
        reason: candidate.files.has("function-core/capability-bundle.json") || candidate.files.has("capability-bundle.json")
          ? "OPERATION_SCHEMA_INVALID"
          : "OPERATION_MISSING",
      }];
    case "INPUT_CONTRACT":
      return [firstInputFinding(assertion, views.bundle, baseline)];
    case "REQUEST_CHAIN":
      return [firstRequestFinding(assertion, views.bundle, baseline)];
    case "BINDINGS":
      return [{ ...base, artifact: "OPERATION", reason: "BINDING_MISMATCH" }];
    case "SOURCE_PROVENANCE":
      return [{ ...base, artifact: "CAPABILITY_DRAFT", reason: "SOURCE_PROVENANCE_MISMATCH" }];
    case "FUNCTION_CORE": {
      if (views.functionCore === undefined) {
        return [{ ...base, artifact: "FUNCTION_CORE", reason: "ARTIFACT_MISSING" }];
      }
      const diagnostic = views.bundle === undefined
        ? { passed: false, reason: "FUNCTION_EXPORT_SET_MISMATCH" }
        : functionCoreBundleContractDiagnostic(candidate, views.functionCore, views.bundle);
      return [{ ...base, artifact: "FUNCTION_CORE", reason: functionStaticReason(diagnostic.reason) }];
    }
    case "FUNCTION_CORE_UNIT":
      if (views.functionCore === undefined || functionFact.failures.length === 0) {
        return [{ ...base, artifact: "FUNCTION_CORE", reason: views.functionCore === undefined ? "ARTIFACT_MISSING" : "FUNCTION_RUNTIME_TEST_FAILED" }];
      }
      return functionFact.failures.map((failure) => ({
        ...base,
        artifact: "FUNCTION_CORE" as const,
        reason: functionRuntimeReason(failure),
        subject_index: failure.subjectIndex,
        behavior: failure.behavior,
      }));
    case "MCP_TOOL": {
      if (views.mcpSource === undefined) return [{ ...base, artifact: "MCP_TOOL", reason: "ARTIFACT_MISSING" }];
      const diagnostic = views.bundle === undefined
        ? { passed: false, reason: "MCP_TOOL_SET_MISMATCH" }
        : mcpBundleContractDiagnostic(candidate, views.mcpSource, views.bundle);
      return [{ ...base, artifact: "MCP_TOOL", reason: mcpStaticReason(diagnostic.reason) }];
    }
    case "MCP_PROTOCOL_DRY_RUN":
      return [{
        ...base,
        artifact: "MCP_TOOL",
        reason: views.mcpSource === undefined ? "ARTIFACT_MISSING" : mcpRuntimeReason(mcpFact.reason),
        behavior: mcpRuntimeBehavior(mcpFact.reason),
        ...(mcpFact.subjectIndex === undefined ? {} : { subject_index: mcpFact.subjectIndex }),
      }];
    case "MCP_DOCUMENTATION": {
      const diagnostic = views.bundle === undefined
        ? { passed: false, reason: "MCP_DOCUMENTATION_CONTENT_INCOMPLETE" as const }
        : mcpDocumentationDiagnostic(views.mcpDocumentation, views.bundle);
      return [{
        ...base,
        artifact: "MCP_DOCUMENTATION",
        reason: diagnostic.reason === "MCP_DOCUMENTATION_PASSED"
          ? "MCP_DOCUMENTATION_CONTENT_INCOMPLETE"
          : diagnostic.reason,
        ...(diagnostic.subjectIndex === undefined ? {} : { subject_index: diagnostic.subjectIndex }),
      }];
    }
    case "SKILL_CONTRACT": {
      if (views.skill === undefined) return [{ ...base, artifact: "SKILL", reason: "ARTIFACT_MISSING" }];
      const diagnostic = views.bundle === undefined
        ? { passed: false, reason: "SKILL_CONTRACT_MISMATCH" }
        : skillDocumentDiagnostic(views.skill, views.bundle);
      const workflowMatches = views.bundle !== undefined && workflowContractMatches(views.workflow, views.bundle, baseline);
      return [{
        ...base,
        artifact: "SKILL",
        reason: workflowMatches ? skillReason(diagnostic.reason) : "SKILL_CONTRACT_MISMATCH",
        ...("subjectIndex" in diagnostic && diagnostic.subjectIndex !== undefined
          ? { subject_index: diagnostic.subjectIndex }
          : {}),
      }];
    }
    case "PAGE_CONTEXT": {
      const diagnostic = pageContextDiagnostic(
        views.page,
        baseline.bundle.capabilities.map((capability) => capability.toolName),
        baseline.pageContext.route,
        baseline.bundle.capabilities
          .filter((capability) => capability.sideEffect !== "read")
          .map((capability) => capability.toolName),
      );
      return [{
        ...base,
        artifact: "PAGE_CONTEXT",
        reason: diagnostic.reason === "PASSED" ? "PAGE_CONTEXT_CONTENT_INCOMPLETE" : diagnostic.reason,
        ...(diagnostic.subjectIndex === undefined ? {} : { subject_index: diagnostic.subjectIndex }),
      }];
    }
    case "SECRET_SAFETY":
      return [{ ...base, artifact: "CANDIDATE_PACKAGE", reason: "SECRET_SAFETY_FAILED" }];
    case "EVIDENCE_COVERAGE":
      return [{ ...base, artifact: "CAPABILITY_DRAFT", reason: "EVIDENCE_COVERAGE_INCOMPLETE" }];
    case "PREFLIGHT":
      return [{ ...base, artifact: "PREFLIGHT_REPORT", reason: "PREFLIGHT_INCOMPLETE" }];
    case "APPROVAL":
      return [{ ...base, artifact: "APPROVAL_AUDIT", reason: "APPROVAL_INCOMPLETE" }];
    case "LIVE_VERIFICATION":
      return [{ ...base, artifact: "LIVE_VERIFICATION", reason: "LIVE_VERIFICATION_INCOMPLETE" }];
    case "EXPORT_MANIFEST":
      return [{ ...base, artifact: "EXPORT_MANIFEST", reason: "EXPORT_INTEGRITY_FAILED" }];
  }
}

function observationFor(assertion: PrivateMetricAssertion, passed: boolean, missing: boolean): AnonymousMetric["observation"] {
  if (passed) return "PASS";
  if (missing) return "MISSING";
  if (assertion.check === "SECRET_SAFETY" || assertion.check === "EXPORT_MANIFEST") return "UNSAFE";
  if (["PREFLIGHT", "APPROVAL", "LIVE_VERIFICATION"].includes(assertion.check)) return "UNVERIFIED";
  return "MISMATCH";
}

export async function buildAnonymousEnvelope(candidate: SafeCandidate, baseline: PrivateBaseline): Promise<AnonymousEvaluationEnvelope> {
  const views = parseCandidateViews(candidate);
  const [functionFact, mcpFact] = await Promise.all([
    functionUnitTestFact(candidate, baseline),
    mcpProtocolTestFact(candidate, baseline),
  ]);
  const metrics = baseline.assertions.metrics.map((assertion) => {
    const passed = evaluateCheck(assertion, candidate, views, baseline, functionFact.passed, mcpFact.passed);
    return {
      id: assertion.id,
      category: assertion.category,
      check: assertion.check,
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
  const findings = baseline.assertions.metrics.flatMap((assertion) =>
    passedById.get(assertion.id) === false
      ? findingsForFailedMetric(assertion, candidate, views, baseline, functionFact, mcpFact)
      : [],
  );
  return AnonymousEvaluationEnvelopeSchema.parse({
    schema_version: "v1",
    case_alias: baseline.caseDefinition.alias,
    metrics,
    gates,
    findings,
  });
}
