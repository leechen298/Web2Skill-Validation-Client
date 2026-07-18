import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import {
  CaseAliasSchema,
  GateIdSchema,
  MetricCategorySchema,
  MetricIdSchema,
} from "../../contracts/src/report-contracts.js";
import { EvaluationBoundaryError } from "./errors.js";
import { pageContextDiagnostic, type PageContext } from "./page-context.js";

const EvidenceRefsSchema = z.array(z.string().min(1)).min(1);

const CapabilityInputSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1),
    type: z.enum(["string", "number", "boolean", "object", "array"]),
    required: z.boolean(),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict();

const BindingSourceSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("input"), inputName: z.string().min(1) }).strict(),
  z
    .object({
      kind: z.literal("prior_response"),
      stepId: z.string().min(1),
      path: z.array(z.string().min(1)).min(1),
    })
    .strict(),
]);

const OperationBindingSchema = z
  .object({
    source: BindingSourceSchema,
    location: z.enum(["path", "query", "body", "header"]),
    path: z.array(z.string().min(1)).min(1),
  })
  .strict();

const OperationStepSchema = z
  .object({
    stepId: z.string().min(1),
    method: z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"]),
    authentication: z.enum(["none", "cookie_session", "runtime_context", "cookie_and_runtime_context"]),
    url: z.string().url(),
    headers: z.record(z.string(), z.string()),
    bodyTemplate: z.unknown().optional(),
    multipartFiles: z.array(
      z.object({
        fieldName: z.string().min(1),
        fileNameInput: z.string().min(1),
        mediaTypeInput: z.string().min(1),
        contentBase64Input: z.string().min(1),
      }).strict(),
    ).min(1).optional(),
    bindings: z.array(OperationBindingSchema),
    successStatusCodes: z.array(z.number().int().min(100).max(599)).min(1),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict();

const OutputSuccessRuleSchema = z
  .object({
    kind: z.literal("output"),
    outputRequired: z.boolean(),
    forbiddenOutputKeys: z.array(z.string()),
    requiredOutputPaths: z.array(z.array(z.string().min(1)).min(1)),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict();

const HttpSuccessRuleSchema = z
  .object({
    kind: z.literal("http_status_and_output"),
    outputRequired: z.boolean(),
    forbiddenOutputKeys: z.array(z.string()),
    requiredOutputPaths: z.array(z.array(z.string().min(1)).min(1)),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict();

const CapabilitySuccessRuleSchema = z.discriminatedUnion("kind", [OutputSuccessRuleSchema, HttpSuccessRuleSchema]);

const LocalImplementationSchema = z.object({ kind: z.literal("local") }).strict();

const HttpImplementationSchema = z
  .object({
    kind: z.literal("http"),
    steps: z.array(OperationStepSchema).min(1),
    outputStepId: z.string().min(1),
  })
  .strict();

export const CapabilitySchema = z
  .object({
    capabilityId: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/),
    toolName: z.string().regex(/^[a-z][a-z0-9_]{2,80}$/),
    functionExport: z.string().regex(/^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/),
    description: z.string().min(1),
    authentication: z.enum(["none", "cookie_session", "runtime_context", "cookie_and_runtime_context"]),
    inputs: z.array(CapabilityInputSchema),
    implementation: z.discriminatedUnion("kind", [LocalImplementationSchema, HttpImplementationSchema]),
    successRule: CapabilitySuccessRuleSchema,
    sideEffect: z.enum(["read", "create", "update", "delete"]),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict()
  .superRefine((capability, context) => {
    const inputNames = capability.inputs.map((input) => input.name);
    if (new Set(inputNames).size !== inputNames.length) {
      context.addIssue({ code: "custom", path: ["inputs"], message: "duplicate inputs" });
    }
    if (capability.implementation.kind === "local") {
      if (capability.successRule.kind !== "output") {
        context.addIssue({ code: "custom", path: ["successRule"], message: "local capability requires output success rule" });
      }
      return;
    }
    if (capability.successRule.kind !== "http_status_and_output") {
      context.addIssue({ code: "custom", path: ["successRule"], message: "http capability requires http success rule" });
    }
    const stepIds = capability.implementation.steps.map((step) => step.stepId);
    if (new Set(stepIds).size !== stepIds.length || !stepIds.includes(capability.implementation.outputStepId)) {
      context.addIssue({ code: "custom", path: ["implementation", "steps"], message: "invalid step graph" });
    }
    const seen = new Set<string>();
    capability.implementation.steps.forEach((step, stepIndex) => {
      if (step.multipartFiles !== undefined) {
        if (step.bodyTemplate !== undefined || !["POST", "PUT", "PATCH"].includes(step.method)) {
          context.addIssue({ code: "custom", path: ["implementation", "steps", stepIndex, "multipartFiles"], message: "invalid multipart body" });
        }
        for (const file of step.multipartFiles) {
          for (const inputName of [file.fileNameInput, file.mediaTypeInput, file.contentBase64Input]) {
            if (!inputNames.includes(inputName)) {
              context.addIssue({ code: "custom", path: ["implementation", "steps", stepIndex, "multipartFiles"], message: "unknown multipart input" });
            }
          }
        }
      }
      step.bindings.forEach((binding, bindingIndex) => {
        if (binding.source.kind === "input" && !inputNames.includes(binding.source.inputName)) {
          context.addIssue({
            code: "custom",
            path: ["implementation", "steps", stepIndex, "bindings", bindingIndex],
            message: "unknown input",
          });
        }
        if (binding.source.kind === "prior_response" && !seen.has(binding.source.stepId)) {
          context.addIssue({
            code: "custom",
            path: ["implementation", "steps", stepIndex, "bindings", bindingIndex],
            message: "invalid prior response",
          });
        }
      });
      seen.add(step.stepId);
    });
  });

export const CapabilityBundleSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    recordingId: z.string().min(1),
    server: z
      .object({
        name: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/),
        description: z.string().min(1),
        evidenceRefs: EvidenceRefsSchema,
      })
      .strict(),
    capabilities: z.array(CapabilitySchema).min(1).max(40),
    handoffs: z.array(
      z
        .object({
          fromCapabilityId: z.string().min(1),
          toCapabilityId: z.string().min(1),
          mappings: z.array(
            z
              .object({
                sourcePath: z.array(z.string().min(1)).min(1),
                targetInput: z.string().min(1),
              })
              .strict(),
          ).min(1),
          required: z.boolean(),
          evidenceRefs: EvidenceRefsSchema,
        })
        .strict(),
    ),
  })
  .strict()
  .superRefine((bundle, context) => {
    for (const field of ["capabilityId", "toolName", "functionExport"] as const) {
      const values = bundle.capabilities.map((capability) => capability[field]);
      if (new Set(values).size !== values.length) {
        context.addIssue({ code: "custom", path: ["capabilities"], message: `duplicate ${field}` });
      }
    }
    const capabilities = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability]));
    bundle.handoffs.forEach((handoff, handoffIndex) => {
      const source = capabilities.get(handoff.fromCapabilityId);
      const target = capabilities.get(handoff.toCapabilityId);
      if (source === undefined || target === undefined || source === target) {
        context.addIssue({ code: "custom", path: ["handoffs", handoffIndex], message: "invalid capability handoff" });
        return;
      }
      const targetInputs = new Set(target.inputs.map((input) => input.name));
      if (handoff.mappings.some((mapping) => !targetInputs.has(mapping.targetInput))) {
        context.addIssue({ code: "custom", path: ["handoffs", handoffIndex, "mappings"], message: "unknown target input" });
      }
    });
  });

const WorkflowOwnerSchema = z.union([
  z.enum(["agent_host", "mcp_runtime", "mcp_session_runtime", "target_api"]),
  z.string().regex(/^function:[a-z][a-z0-9-]{2,80}$/),
]);

export const WorkflowSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    workflowId: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/),
    kind: z.literal("constrained-write-subgraph"),
    entryCondition: z.string().regex(/^[a-z][a-z0-9_]{2,120}$/),
    steps: z.array(
      z.object({
        stepId: z.string().regex(/^[a-z][a-z0-9-]{1,80}$/),
        capabilityId: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/).optional(),
        owner: z.enum(["agent_host", "mcp_runtime", "target_api"]).optional(),
        condition: z.string().regex(/^[a-z][a-z0-9_]{2,120}$/).optional(),
        requires: z.array(z.string().regex(/^[a-z][a-z0-9_]{2,120}$/)).min(1),
        retry: z.enum(["read_only_bounded", "not_applicable", "never"]),
        maxAttempts: z.number().int().positive().max(3).optional(),
      }).strict().superRefine((step, context) => {
        if ((step.capabilityId === undefined) === (step.owner === undefined)) {
          context.addIssue({ code: "custom", message: "workflow step requires exactly one executor" });
        }
        if (step.retry === "never" && step.maxAttempts !== 1) {
          context.addIssue({ code: "custom", path: ["maxAttempts"], message: "never retry requires one attempt" });
        }
        if (step.retry !== "never" && step.maxAttempts !== undefined) {
          context.addIssue({ code: "custom", path: ["maxAttempts"], message: "maxAttempts only belongs to never retry" });
        }
      }),
    ).min(1),
    bindings: z.array(
      z.object({
        from: z.string().regex(/^[A-Za-z0-9_.-]{3,180}$/),
        to: z.string().regex(/^[A-Za-z0-9_.-]{3,180}$/),
        constraint: z.enum(["canonical_equal", "equal"]).optional(),
      }).strict(),
    ).min(1),
    enforcement: z.array(
      z.object({
        constraint: z.enum([
          "selection_tokens_same_origin",
          "attachment_tokens_from_approved_upload",
          "request_equal_to_validated_request",
          "confirmation_before_side_effect",
          "upload_confirmation_before_transfer",
          "create_at_most_once_no_retry",
        ]),
        owners: z.array(WorkflowOwnerSchema).min(1),
      }).strict(),
    ).min(1),
    unknownOutcomePolicy: z.string().min(12),
  })
  .strict()
  .superRefine((workflow, context) => {
    if (new Set(workflow.steps.map((step) => step.stepId)).size !== workflow.steps.length) {
      context.addIssue({ code: "custom", path: ["steps"], message: "duplicate workflow step" });
    }
    if (new Set(workflow.enforcement.map((item) => item.constraint)).size !== workflow.enforcement.length) {
      context.addIssue({ code: "custom", path: ["enforcement"], message: "duplicate workflow enforcement" });
    }
  });

export const IndependentOperationSchema = z
  .object({
    schemaVersion: z.literal("v0"),
    recordingId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1),
    authentication: z.enum(["none", "cookie_session", "runtime_context", "cookie_and_runtime_context"]),
    inputs: z.array(CapabilityInputSchema),
    steps: z.array(OperationStepSchema).min(1),
    outputStepId: z.string().min(1),
    successRule: HttpSuccessRuleSchema,
    sideEffect: z.enum(["read", "create", "update", "delete"]),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict()
  .superRefine((operation, context) => {
    const stepIds = operation.steps.map((step) => step.stepId);
    if (new Set(stepIds).size !== stepIds.length || !stepIds.includes(operation.outputStepId)) {
      context.addIssue({ code: "custom", path: ["steps"], message: "invalid step graph" });
    }
    const inputNames = operation.inputs.map((input) => input.name);
    if (new Set(inputNames).size !== inputNames.length) {
      context.addIssue({ code: "custom", path: ["inputs"], message: "duplicate inputs" });
    }
    const seen = new Set<string>();
    operation.steps.forEach((step, stepIndex) => {
      step.bindings.forEach((binding, bindingIndex) => {
        if (binding.source.kind === "input" && !inputNames.includes(binding.source.inputName)) {
          context.addIssue({ code: "custom", path: ["steps", stepIndex, "bindings", bindingIndex], message: "unknown input" });
        }
        if (binding.source.kind === "prior_response" && !seen.has(binding.source.stepId)) {
          context.addIssue({ code: "custom", path: ["steps", stepIndex, "bindings", bindingIndex], message: "invalid prior response" });
        }
      });
      seen.add(step.stepId);
    });
  });

const CatalogSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    cases: z.array(
      z
        .object({
          name: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/),
          alias: CaseAliasSchema,
          directory: z.string().regex(/^[a-z][a-z0-9-]{2,80}$/),
        })
        .strict(),
    ),
  })
  .strict();

const CaseDefinitionSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    alias: CaseAliasSchema,
    route: z.string().regex(/^\/[A-Za-z0-9/_-]*$/),
    privateName: z.string().min(1),
    businessDomain: z.string().min(1),
    expectedProvenance: z.array(
      z
        .object({
          field: z.string().min(1),
          source: z.enum(["provided", "context", "constant", "prior_response"]),
        })
        .strict(),
    ),
    requiredArtifacts: z.array(z.string().min(1)).min(1),
    generationBoundary: z
      .object({
        operationTransport: z.enum(["multi_capability_http_and_local", "json_http_chain"]),
        excludedCapabilities: z.array(z.string().min(1)),
        coveredBy: z.array(z.enum(["UI_MATRIX", "TABLE_READ", "FORM_CREATE", "EVIDENCE_COVERAGE"])).min(1),
        privateRationale: z.string().min(1),
      })
      .strict()
      .optional(),
  })
  .strict();

export const MetricCheckSchema = z.enum([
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
  "SKILL_CONTRACT",
  "PAGE_CONTEXT",
  "SECRET_SAFETY",
  "EVIDENCE_COVERAGE",
  "PREFLIGHT",
  "APPROVAL",
  "LIVE_VERIFICATION",
  "EXPORT_MANIFEST",
]);

export const PrivateAssertionsSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    metrics: z
      .array(
        z
          .object({
            id: MetricIdSchema,
            category: MetricCategorySchema,
            weight: z.number().int().min(1).max(10),
            check: MetricCheckSchema,
            gate: z.boolean(),
          })
          .strict(),
      )
      .min(1),
    gates: z
      .array(
        z
          .object({
            id: GateIdSchema,
            metricIds: z.array(MetricIdSchema).min(1),
          })
          .strict(),
      )
      .min(1),
  })
  .strict()
  .superRefine((value, context) => {
    const metricIds = new Set(value.metrics.map((metric) => metric.id));
    if (metricIds.size !== value.metrics.length) {
      context.addIssue({ code: "custom", path: ["metrics"], message: "duplicate metrics" });
    }
    for (const gate of value.gates) {
      if (gate.metricIds.some((id) => !metricIds.has(id))) {
        context.addIssue({ code: "custom", path: ["gates"], message: "unknown gate metric" });
      }
    }
  });

const McpConfigV2Schema = z
  .object({
    schemaVersion: z.literal("v2"),
    protocolVersion: z.literal("2025-11-25"),
    transport: z.literal("stdio"),
    allowedRuntimeOrigins: z.array(z.string().url()).min(1).max(8),
    documentationLanguage: z.literal("zh-CN"),
    tools: z.array(
      z
        .object({
          capabilityId: z.string().min(1),
          toolName: z.string().min(1),
          functionExport: z.string().min(1),
          attachmentCount: z.number().int().nonnegative(),
        })
        .strict(),
    ).min(1).max(40),
  })
  .strict()
  .superRefine((value, context) => {
    for (const [index, originText] of value.allowedRuntimeOrigins.entries()) {
      const url = new URL(originText);
      if (url.origin !== originText || url.username !== "" || url.password !== "") {
        context.addIssue({ code: "custom", path: ["allowedRuntimeOrigins", index], message: "origin required" });
      }
    }
    for (const field of ["capabilityId", "toolName", "functionExport"] as const) {
      const values = value.tools.map((tool) => tool[field]);
      if (new Set(values).size !== values.length) {
        context.addIssue({ code: "custom", path: ["tools"], message: `duplicate ${field}` });
      }
    }
  });

const FunctionTestSuiteSchema = z
  .object({
    schemaVersion: z.literal("v2"),
    tests: z
      .array(
        z
          .object({
            id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]{2,80}$/),
            capabilityId: z.string().min(1),
            publicBehavior: z.enum([
              "SUCCESS_PATH",
              "INVALID_INPUT_REJECTION",
              "DEPENDENT_OPTION",
              "STOP_ON_FAILURE",
              "NO_AUTOMATIC_RETRY",
              "REQUIRED_OUTPUT",
              "BUSINESS_VALIDATION",
              "RECEIPT_VALIDATION",
            ]),
            input: z.record(z.string(), z.json()),
            responses: z
              .array(
                z
                  .object({
                    stepId: z.string().min(1),
                    status: z.number().int().min(100).max(599),
                    body: z.unknown(),
                    networkError: z.literal(true).optional(),
                  })
                  .strict(),
              )
              .max(100),
            expected: z.discriminatedUnion("kind", [
              z.object({ kind: z.literal("return"), output: z.unknown() }).strict(),
              z.object({ kind: z.literal("throw") }).strict(),
            ]),
          })
          .strict(),
      )
      .min(1)
      .max(200),
  })
  .strict()
  .superRefine((suite, context) => {
    if (new Set(suite.tests.map((test) => test.id)).size !== suite.tests.length) {
      context.addIssue({ code: "custom", path: ["tests"], message: "duplicate function test id" });
    }
  });

export type IndependentOperation = z.infer<typeof IndependentOperationSchema>;
export type Capability = z.infer<typeof CapabilitySchema>;
export type CapabilityBundle = z.infer<typeof CapabilityBundleSchema>;
export type ConstrainedWorkflow = z.infer<typeof WorkflowSchema>;
export type PrivateMetricAssertion = z.infer<typeof PrivateAssertionsSchema>["metrics"][number];
export type FunctionTestSuite = z.infer<typeof FunctionTestSuiteSchema>;
export type McpConfigV2 = z.infer<typeof McpConfigV2Schema>;
export type PrivateBaseline = Readonly<{
  caseDefinition: z.infer<typeof CaseDefinitionSchema>;
  bundle: CapabilityBundle;
  pageDocumentation: string;
  pageContext: PageContext;
  functionCore: string;
  mcpConfig: McpConfigV2;
  mcpSource: string;
  mcpDocumentation: string;
  skill: string;
  workflow?: ConstrainedWorkflow;
  assertions: z.infer<typeof PrivateAssertionsSchema>;
  functionTests: FunctionTestSuite;
}>;

function invalidBaseline(): never {
  throw new EvaluationBoundaryError("INVALID_BASELINE");
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

async function readRegularFile(root: string, relativePath: string): Promise<string> {
  try {
    const absolute = path.join(root, relativePath);
    const fileStat = await lstat(absolute);
    if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > 4 * 1024 * 1024) invalidBaseline();
    const resolved = await realpath(absolute);
    if (!isInside(root, resolved)) invalidBaseline();
    return await readFile(resolved, "utf8");
  } catch (error) {
    if (error instanceof EvaluationBoundaryError) throw error;
    invalidBaseline();
  }
}

async function readOptionalRegularFile(root: string, relativePath: string): Promise<string | undefined> {
  try {
    const absolute = path.join(root, relativePath);
    const fileStat = await lstat(absolute);
    if (fileStat.isSymbolicLink() || !fileStat.isFile() || fileStat.size > 4 * 1024 * 1024) invalidBaseline();
    const resolved = await realpath(absolute);
    if (!isInside(root, resolved)) invalidBaseline();
    return await readFile(resolved, "utf8");
  } catch (error) {
    if (error instanceof EvaluationBoundaryError) throw error;
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return undefined;
    invalidBaseline();
  }
}

function parsePrivateJson<T>(schema: z.ZodType<T>, text: string): T {
  try {
    return schema.parse(JSON.parse(text) as unknown);
  } catch {
    invalidBaseline();
  }
}

function privateChineseDocumentationValid(
  mcpDocumentation: string,
  skill: string,
  bundle: CapabilityBundle,
): boolean {
  const hasChinese = (text: string): boolean => /[\u3400-\u9fff]/u.test(text);
  if (!hasChinese(mcpDocumentation) || !hasChinese(skill)) return false;
  const requiredManualTerms = [
    "tools/list",
    "tools/call",
    "inputSchema",
    "outputSchema",
    "structuredContent",
    "isError",
    "annotations",
    "dry-run",
    "入参",
    "出参",
    "错误",
    "示例",
  ];
  if (requiredManualTerms.some((term) => !mcpDocumentation.includes(term)) ||
    (!mcpDocumentation.includes("handoff") && !mcpDocumentation.includes("交接"))) return false;
  const escaped = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return bundle.capabilities.every((capability) =>
    new RegExp("^#{2,6}\\s+[^\\n]*`" + escaped(capability.toolName) + "`[^\\n]*$", "mu").test(mcpDocumentation) &&
    skill.includes(capability.toolName) &&
    capability.inputs.every((input) => mcpDocumentation.includes(`\`${input.name}\``))
  );
}

function capabilityValueMatches(value: unknown, type: Capability["inputs"][number]["type"]): boolean {
  if (type === "array") return Array.isArray(value);
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return typeof value === type;
}

function validateMcpConfig(bundle: CapabilityBundle, config: McpConfigV2): void {
  if (config.tools.length !== bundle.capabilities.length) invalidBaseline();
  const configured = new Map(config.tools.map((tool) => [tool.capabilityId, tool]));
  for (const capability of bundle.capabilities) {
    const tool = configured.get(capability.capabilityId);
    if (tool === undefined || tool.toolName !== capability.toolName || tool.functionExport !== capability.functionExport) {
      invalidBaseline();
    }
  }
}

function validateFunctionTests(bundle: CapabilityBundle, suite: FunctionTestSuite): void {
  const capabilities = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability]));
  for (const capability of bundle.capabilities) {
    if (!suite.tests.some((vector) => vector.capabilityId === capability.capabilityId && vector.expected.kind === "return")) {
      invalidBaseline();
    }
  }
  for (const vector of suite.tests) {
    const capability = capabilities.get(vector.capabilityId);
    if (capability === undefined) invalidBaseline();
    const inputs = new Map(capability.inputs.map((input) => [input.name, input]));
    if (vector.expected.kind === "return" && (
      Object.keys(vector.input).some((name) => !inputs.has(name)) ||
      capability.inputs.some((input) => input.required && vector.input[input.name] === undefined) ||
      capability.inputs.some((input) =>
        vector.input[input.name] !== undefined && !capabilityValueMatches(vector.input[input.name], input.type)
      )
    )) invalidBaseline();

    const steps = capability.implementation.kind === "http" ? capability.implementation.steps : [];
    if (vector.expected.kind === "return" && (
      vector.responses.length !== steps.length ||
      vector.responses.some((response, index) =>
        response.stepId !== steps[index]?.stepId ||
        !steps[index]!.successStatusCodes.includes(response.status) ||
        response.networkError === true
      )
    )) invalidBaseline();
    if (vector.expected.kind === "throw" && (
      vector.responses.length > steps.length ||
      vector.responses.some((response, index) => response.stepId !== steps[index]?.stepId)
    )) invalidBaseline();
  }
}

function validateWorkflow(bundle: CapabilityBundle, workflow: ConstrainedWorkflow | undefined): void {
  const capabilities = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability]));
  const writeCapabilities = bundle.capabilities.filter((capability) => capability.sideEffect !== "read");
  if (writeCapabilities.length === 0) {
    if (workflow !== undefined) invalidBaseline();
    return;
  }
  if (workflow === undefined) invalidBaseline();
  for (const step of workflow.steps) {
    if (step.capabilityId !== undefined && !capabilities.has(step.capabilityId)) invalidBaseline();
  }
  for (const capability of writeCapabilities) {
    const stepIndex = workflow.steps.findIndex((step) => step.capabilityId === capability.capabilityId);
    if (stepIndex < 0) invalidBaseline();
    const step = workflow.steps[stepIndex]!;
    const hasConfirmation = step.requires.includes("host_confirmation") ||
      (capability.toolName === "upload_procurement_attachment" && step.requires.includes("upload_confirmation"));
    if (step.retry !== "never" || step.maxAttempts !== 1 || !hasConfirmation) {
      invalidBaseline();
    }
    if (!workflow.steps.slice(0, stepIndex).some((candidate) => candidate.owner === "agent_host")) {
      invalidBaseline();
    }
  }
  const functionOwners = workflow.enforcement.flatMap((item) => item.owners)
    .filter((owner) => owner.startsWith("function:"))
    .map((owner) => owner.slice("function:".length));
  if (functionOwners.some((capabilityId) => !capabilities.has(capabilityId))) invalidBaseline();
  const requiredConstraints = new Set<string>([
    "selection_tokens_same_origin",
    "request_equal_to_validated_request",
    "confirmation_before_side_effect",
    "create_at_most_once_no_retry",
  ]);
  if (writeCapabilities.some((capability) => capability.toolName === "upload_procurement_attachment")) {
    requiredConstraints.add("attachment_tokens_from_approved_upload");
    requiredConstraints.add("upload_confirmation_before_transfer");
  }
  const actualConstraints = new Set<string>(workflow.enforcement.map((item) => item.constraint));
  if ([...requiredConstraints].some((constraint) => !actualConstraints.has(constraint))) invalidBaseline();
  const createCapability = writeCapabilities.find((capability) => capability.toolName === "create_procurement_request");
  if (createCapability !== undefined) {
    const createStep = workflow.steps.find((step) => step.capabilityId === createCapability.capabilityId);
    if (createStep === undefined || !createStep.requires.includes("validation_check_id")) invalidBaseline();
    if (!workflow.bindings.some((binding) =>
      binding.to === "create.input.validationCheckId" && binding.from.endsWith(".output.checkId")
    )) invalidBaseline();
    if (!workflow.bindings.some((binding) =>
      binding.to === "create.input.request" && binding.constraint === "canonical_equal"
    )) invalidBaseline();
  }
}

export async function loadPrivateBaseline(privateRootInput: string, caseName: string): Promise<PrivateBaseline> {
  if (!/^[a-z][a-z0-9-]{2,80}$/.test(caseName)) invalidBaseline();
  let privateRoot: string;
  try {
    privateRoot = await realpath(privateRootInput);
  } catch {
    invalidBaseline();
  }
  const catalog = parsePrivateJson(CatalogSchema, await readRegularFile(privateRoot, "catalog.json"));
  const item = catalog.cases.find((entry) => entry.name === caseName);
  if (item === undefined) invalidBaseline();
  const caseRoot = await realpath(path.join(privateRoot, item.directory)).catch(invalidBaseline);
  if (!isInside(privateRoot, caseRoot)) invalidBaseline();

  const [caseText, bundleText, pageDocumentation, functionCore, mcpConfigText, mcpSource, mcpDocumentation, skill, workflowText, assertionsText, functionTestsText] = await Promise.all([
    readRegularFile(caseRoot, "case.json"),
    readRegularFile(caseRoot, "capability-bundle.json"),
    readRegularFile(caseRoot, "PAGE.md"),
    readRegularFile(caseRoot, "function-core/index.mjs"),
    readRegularFile(caseRoot, "mcp-tool/config.json"),
    readRegularFile(caseRoot, "mcp-tool/index.mjs"),
    readRegularFile(caseRoot, "MCP.zh-CN.md"),
    readRegularFile(caseRoot, "SKILL.md"),
    readOptionalRegularFile(caseRoot, "workflow.json"),
    readRegularFile(caseRoot, "assertions.json"),
    readRegularFile(caseRoot, "function-tests.json"),
  ]);
  const caseDefinition = parsePrivateJson(CaseDefinitionSchema, caseText);
  if (caseDefinition.alias !== item.alias) invalidBaseline();
  const bundle = parsePrivateJson(CapabilityBundleSchema, bundleText);
  const pageDiagnostic = pageContextDiagnostic(
    pageDocumentation,
    bundle.capabilities.map((capability) => capability.toolName),
    caseDefinition.route,
  );
  if (!pageDiagnostic.passed || pageDiagnostic.context === undefined) invalidBaseline();
  const parsedMcpConfig = parsePrivateJson(McpConfigV2Schema, mcpConfigText);
  validateMcpConfig(bundle, parsedMcpConfig);
  if (!privateChineseDocumentationValid(mcpDocumentation, skill, bundle)) invalidBaseline();
  const functionTests = parsePrivateJson(FunctionTestSuiteSchema, functionTestsText);
  validateFunctionTests(bundle, functionTests);
  const workflow = workflowText === undefined ? undefined : parsePrivateJson(WorkflowSchema, workflowText);
  validateWorkflow(bundle, workflow);
  const assertions = parsePrivateJson(PrivateAssertionsSchema, assertionsText);
  if (assertions.metrics.filter((metric) => metric.check === "PAGE_CONTEXT").length !== 1) invalidBaseline();
  return Object.freeze({
    caseDefinition,
    bundle,
    pageDocumentation,
    pageContext: pageDiagnostic.context,
    functionCore,
    mcpConfig: parsedMcpConfig,
    mcpSource,
    mcpDocumentation,
    skill,
    ...(workflow === undefined ? {} : { workflow }),
    assertions,
    functionTests,
  });
}
