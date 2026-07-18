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

const EvidenceRefsSchema = z.array(z.string().min(1)).min(1);

const OperationInputSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().min(1),
    type: z.enum(["string", "number", "boolean"]),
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
    bindings: z.array(OperationBindingSchema),
    successStatusCodes: z.array(z.number().int().min(100).max(599)).min(1),
    evidenceRefs: EvidenceRefsSchema,
  })
  .strict();

export const IndependentOperationSchema = z
  .object({
    schemaVersion: z.literal("v0"),
    recordingId: z.string().min(1),
    name: z.string().min(1),
    description: z.string().min(1),
    authentication: z.enum(["none", "cookie_session", "runtime_context", "cookie_and_runtime_context"]),
    inputs: z.array(OperationInputSchema),
    steps: z.array(OperationStepSchema).min(1),
    outputStepId: z.string().min(1),
    successRule: z
      .object({
        kind: z.literal("http_status_and_output"),
        outputRequired: z.boolean(),
        forbiddenOutputKeys: z.array(z.string()),
        requiredOutputPaths: z.array(z.array(z.string().min(1)).min(1)),
        evidenceRefs: EvidenceRefsSchema,
      })
      .strict(),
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
        operationTransport: z.literal("json_http_chain"),
        excludedCapabilities: z.array(z.literal("multipart_upload")).min(1),
        coveredBy: z.array(z.enum(["UI_MATRIX", "EVIDENCE_COVERAGE"])).min(1),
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
  "MCP_TOOL",
  "SKILL_CONTRACT",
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

const McpConfigSchema = z
  .object({
    schemaVersion: z.literal("v1"),
    transport: z.literal("stdio"),
    toolName: z.string().min(1),
    sideEffect: z.enum(["read", "create", "update", "delete"]),
    authentication: z.enum(["none", "cookie_session", "runtime_context", "cookie_and_runtime_context"]),
  })
  .strict();

export type IndependentOperation = z.infer<typeof IndependentOperationSchema>;
export type PrivateMetricAssertion = z.infer<typeof PrivateAssertionsSchema>["metrics"][number];
export type PrivateBaseline = Readonly<{
  caseDefinition: z.infer<typeof CaseDefinitionSchema>;
  operation: IndependentOperation;
  functionCore: string;
  mcpConfig: z.infer<typeof McpConfigSchema>;
  mcpSource: string;
  skill: string;
  assertions: z.infer<typeof PrivateAssertionsSchema>;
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

function parsePrivateJson<T>(schema: z.ZodType<T>, text: string): T {
  try {
    return schema.parse(JSON.parse(text) as unknown);
  } catch {
    invalidBaseline();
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

  const [caseText, operationText, functionCore, mcpConfigText, mcpSource, skill, assertionsText] = await Promise.all([
    readRegularFile(caseRoot, "case.json"),
    readRegularFile(caseRoot, "operation.json"),
    readRegularFile(caseRoot, "function-core/index.mjs"),
    readRegularFile(caseRoot, "mcp-tool/config.json"),
    readRegularFile(caseRoot, "mcp-tool/index.mjs"),
    readRegularFile(caseRoot, "SKILL.md"),
    readRegularFile(caseRoot, "assertions.json"),
  ]);
  const caseDefinition = parsePrivateJson(CaseDefinitionSchema, caseText);
  if (caseDefinition.alias !== item.alias) invalidBaseline();
  return Object.freeze({
    caseDefinition,
    operation: parsePrivateJson(IndependentOperationSchema, operationText),
    functionCore,
    mcpConfig: parsePrivateJson(McpConfigSchema, mcpConfigText),
    mcpSource,
    skill,
    assertions: parsePrivateJson(PrivateAssertionsSchema, assertionsText),
  });
}
