import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { CapabilityBundle } from "../../packages/evaluator/src/private-baseline.js";

type McpConfig = Readonly<{
  schemaVersion: "v2";
  protocolVersion: "2025-11-25";
  transport: "stdio";
  allowedRuntimeOrigins: readonly string[];
  documentationLanguage: "zh-CN";
  tools: readonly Readonly<{
    capabilityId: string;
    toolName: string;
    functionExport: string;
    attachmentCount: number;
  }>[];
}>;

function sha256(value: string | Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

async function writeJson(filePath: string, value: unknown): Promise<string> {
  const text = `${JSON.stringify(value, null, 2)}\n`;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, text, "utf8");
  return text;
}

function rewriteRuntimeOrigin(bundle: CapabilityBundle, runtimeOrigin: string): CapabilityBundle {
  const rewritten = structuredClone(bundle);
  for (const capability of rewritten.capabilities) {
    if (capability.implementation.kind !== "http") continue;
    for (const step of capability.implementation.steps) {
      const recorded = new URL(step.url);
      step.url = `${runtimeOrigin}${step.url.slice(recorded.origin.length)}`;
    }
  }
  return rewritten;
}

function rewriteSourceOrigin(source: string, bundle: CapabilityBundle, runtimeOrigin: string): string {
  const recordedOrigins = new Set(
    bundle.capabilities.flatMap((capability) =>
      capability.implementation.kind === "http"
        ? capability.implementation.steps.map((step) => new URL(step.url).origin)
        : [],
    ),
  );
  let rewritten = source;
  for (const origin of recordedOrigins) rewritten = rewritten.replaceAll(origin, runtimeOrigin);
  return rewritten;
}

function selfContainedMcpSource(source: string): string {
  const protocolRuntime = `import readline from "node:readline";

const schema = (type, checks = []) => ({
  type,
  required: true,
  checks,
  strict() { return this; },
  passthrough() { return { ...this, allowsAdditionalProperties: true }; },
  extend(shape) { return { ...this, shape: { ...this.shape, ...shape } }; },
  optional() { return { ...this, required: false }; },
  describe(description) { return { ...this, description }; },
  trim() { return { ...this, checks: [...this.checks, ["trim", true]] }; },
  date() { return { ...this, checks: [...this.checks, ["date", true]] }; },
  datetime() { return { ...this, checks: [...this.checks, ["datetime", true]] }; },
  url() { return { ...this, checks: [...this.checks, ["url", true]] }; },
  length(value) { return { ...this, checks: [...this.checks, ["length", value]] }; },
  refine(predicate) { return { ...this, checks: [...this.checks, ["refine", predicate]] }; },
  min(value) { return { ...this, checks: [...this.checks, ["min", value]] }; },
  max(value) { return { ...this, checks: [...this.checks, ["max", value]] }; },
  regex(value) { return { ...this, checks: [...this.checks, ["regex", value]] }; },
  int() { return { ...this, checks: [...this.checks, ["int", true]] }; },
  positive() { return { ...this, checks: [...this.checks, ["positive", true]] }; },
  nonnegative() { return { ...this, checks: [...this.checks, ["nonnegative", true]] }; },
});
const z = {
  string: () => schema("string"),
  number: () => schema("number"),
  boolean: () => schema("boolean"),
  unknown: () => schema("unknown"),
  enum: (values) => schema("string", [["enum", values]]),
  literal: (value) => schema(typeof value, [["literal", value]]),
  array: (item) => schema("array", [["item", item]]),
  object: (shape) => ({ ...schema("object"), shape }),
  record: (_key, value) => schema("object", [["record", value]]),
  tuple: (items) => schema("array", [["tuple", items]]),
  union: (variants) => ({ ...schema("union"), variants }),
};

function descriptorToJsonSchema(descriptor) {
  const described = descriptor.description === undefined ? {} : { description: descriptor.description };
  if (descriptor.type === "union") return { ...described, anyOf: descriptor.variants.map(descriptorToJsonSchema) };
  if (descriptor.type === "object" && descriptor.shape !== undefined) {
    const properties = Object.fromEntries(Object.entries(descriptor.shape).map(([name, field]) => [name, descriptorToJsonSchema(field)]));
    const required = Object.entries(descriptor.shape).filter(([, field]) => field.required).map(([name]) => name);
    return { type: "object", properties, required, additionalProperties: descriptor.allowsAdditionalProperties === true, ...described };
  }
  const output = { ...(descriptor.type === "unknown" ? {} : { type: descriptor.type }), ...described };
  for (const [kind, expected] of descriptor.checks) {
    if (kind === "enum") output.enum = expected;
    if (kind === "literal") output.const = expected;
    if (kind === "min") typeof expected === "number" && (output.minLength = expected);
    if (kind === "max") typeof expected === "number" && (output.maxLength = expected);
    if (kind === "regex") output.pattern = expected.source;
    if (kind === "int") output.type = "integer";
    if (kind === "positive") output.minimum = 0;
    if (kind === "nonnegative") output.minimum = 0;
    if (kind === "length") {
      if (descriptor.type === "array") output.minItems = output.maxItems = expected;
      else output.minLength = output.maxLength = expected;
    }
    if (kind === "date") output.format = "date";
    if (kind === "datetime") output.format = "date-time";
    if (kind === "url") output.format = "uri";
    if (kind === "item") output.items = descriptorToJsonSchema(expected);
    if (kind === "tuple") {
      output.prefixItems = expected.map(descriptorToJsonSchema);
      output.minItems = expected.length;
      output.maxItems = expected.length;
    }
    if (kind === "record") output.additionalProperties = descriptorToJsonSchema(expected);
  }
  return output;
}

function validValue(value, descriptor) {
  if (descriptor.type === "union") return descriptor.variants.some((variant) => validValue(value, variant));
  if (descriptor.type === "array" ? !Array.isArray(value) : descriptor.type === "object"
    ? typeof value !== "object" || value === null || Array.isArray(value)
    : descriptor.type !== "unknown" && typeof value !== descriptor.type) return false;
  if (descriptor.type === "object" && descriptor.shape !== undefined) {
    if (descriptor.allowsAdditionalProperties !== true && Object.keys(value).some((name) => !Object.hasOwn(descriptor.shape, name))) {
      return false;
    }
    for (const [name, field] of Object.entries(descriptor.shape)) {
      const fieldValue = value[name];
      if (fieldValue === undefined ? field.required : !validValue(fieldValue, field)) return false;
    }
  }
  return descriptor.checks.every(([kind, expected]) => {
    if (kind === "min") return typeof value === "string" || Array.isArray(value) ? value.length >= expected : value >= expected;
    if (kind === "max") return typeof value === "string" || Array.isArray(value) ? value.length <= expected : value <= expected;
    if (kind === "regex") return typeof value === "string" && expected.test(value);
    if (kind === "int") return Number.isInteger(value);
    if (kind === "positive") return typeof value === "number" && value > 0;
    if (kind === "nonnegative") return typeof value === "number" && value >= 0;
    if (kind === "length") return (typeof value === "string" || Array.isArray(value)) && value.length === expected;
    if (kind === "trim") return typeof value === "string" && value === value.trim();
    if (kind === "date") return typeof value === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(value);
    if (kind === "datetime") return typeof value === "string" && !Number.isNaN(Date.parse(value));
    if (kind === "url") { try { new URL(value); return true; } catch { return false; } }
    if (kind === "refine") return expected(value);
    if (kind === "enum") return expected.includes(value);
    if (kind === "literal") return value === expected;
    if (kind === "item") return value.every((item) => validValue(item, expected));
    if (kind === "tuple") return value.length === expected.length && value.every((item, index) => validValue(item, expected[index]));
    if (kind === "record") return Object.values(value).every((item) => validValue(item, expected));
    return false;
  });
}

function validateInput(shape, input) {
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new Error("invalid input");
  const fields = shape.shape ?? shape;
  if (Object.keys(input).some((name) => !Object.hasOwn(fields, name))) throw new Error("invalid input");
  for (const [name, descriptor] of Object.entries(fields)) {
    const value = input[name];
    if (value === undefined ? descriptor.required : !validValue(value, descriptor)) throw new Error("invalid input");
  }
}

class StdioServerTransport {}
class McpServer {
  constructor(info) { this.info = info; this.tools = new Map(); }
  registerTool(name, config, callback) { this.tools.set(name, { config, callback }); }
  async connect(_transport) {
    const lines = readline.createInterface({ input: process.stdin });
    const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");
    lines.on("line", async (line) => {
      const message = JSON.parse(line);
      if (message.method === "initialize") {
        send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: this.info } });
      } else if (message.method === "tools/list") {
        send({ jsonrpc: "2.0", id: message.id, result: { tools: [...this.tools].map(([name, tool]) => ({
          name,
          title: tool.config.title,
          description: tool.config.description,
          inputSchema: descriptorToJsonSchema(tool.config.inputSchema),
          outputSchema: descriptorToJsonSchema(tool.config.outputSchema),
          annotations: tool.config.annotations,
        })) } });
      } else if (message.method === "tools/call") {
        try {
          const tool = this.tools.get(message.params.name);
          if (tool === undefined) throw new Error("unknown tool");
          validateInput(tool.config.inputSchema, message.params.arguments);
          send({ jsonrpc: "2.0", id: message.id, result: await tool.callback(message.params.arguments) });
        } catch (error) {
          send({
            jsonrpc: "2.0",
            id: message.id,
            result: {
              isError: true,
              content: [{ type: "text", text: error instanceof Error ? error.message : "Tool execution failed" }],
            },
          });
        }
      }
    });
  }
}
`;
  return `${protocolRuntime}\n${source
    .replace('import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";\n', "")
    .replace('import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";\n', "")
    .replace('import { z } from "zod";\n', "")
    .replaceAll("z.record(z.string(), z.unknown())", "z.object({})")}`;
}

function candidateCapabilityDraft(bundle: CapabilityBundle): unknown {
  const capabilities = new Map(bundle.capabilities.map((capability) => [capability.capabilityId, capability]));
  const qualifiedInputs = bundle.capabilities.flatMap((capability) =>
    capability.inputs.map((input) => {
      const handoff = bundle.handoffs.find((candidate) =>
        candidate.toCapabilityId === capability.capabilityId &&
        candidate.mappings.some((mapping) => mapping.targetInput === input.name)
      );
      const sourceCapability = handoff === undefined ? undefined : capabilities.get(handoff.fromCapabilityId);
      const sourceMapping = handoff?.mappings.find((mapping) => mapping.targetInput === input.name);
      const source = handoff !== undefined
        ? "prior_response" as const
        : capability.authentication.includes("runtime_context")
          ? "context" as const
          : "provided" as const;
      return {
        capability,
        input,
        qualifiedName: `tools.${capability.toolName}.input.${input.name}`,
        source,
        sourceDetail: source === "prior_response"
          ? `prior_response:${sourceCapability?.toolName ?? "upstream"}:/${sourceMapping?.sourcePath.join("/") ?? "output"}`
          : `Demonstrated ${source} source.`,
        evidenceRefs: [...new Set([
          ...input.evidenceRefs,
          ...capability.evidenceRefs,
          ...(handoff?.evidenceRefs ?? []),
        ])],
      };
    }),
  );
  let order = 0;
  return {
    schemaVersion: "v1",
    recordingId: bundle.recordingId,
    status: "ready",
    inputs: qualifiedInputs.map(({ input, qualifiedName, evidenceRefs }) => ({
      name: qualifiedName,
      valueType: input.type,
      required: input.required,
      description: input.description,
      evidenceRefs,
    })),
    provenance: qualifiedInputs.map(({ qualifiedName, source, sourceDetail, evidenceRefs }) => ({
      field: qualifiedName,
      source,
      sourceDetail,
      evidenceRefs,
    })),
    requestChain: bundle.capabilities.flatMap((capability) =>
      capability.implementation.kind === "http"
        ? capability.implementation.steps.map((step) => ({
          stepId: `${capability.toolName}.${step.stepId}`,
          order: order++,
          method: step.method,
          urlTemplate: step.url,
          authentication: step.authentication,
          inputMappings: step.bindings.flatMap((binding) =>
            binding.source.kind === "input"
              ? [{
                inputName: binding.source.inputName,
                target: binding.location,
                targetPath: binding.path.join("."),
                evidenceRefs: step.evidenceRefs,
              }]
              : [],
          ),
          evidenceRefs: step.evidenceRefs,
        }))
        : [],
    ),
    missingEvidence: [],
  };
}

async function optionalFile(filePath: string): Promise<string | undefined> {
  try {
    return await readFile(filePath, "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

export async function refreshCandidateManifest(root: string): Promise<void> {
  const { readdir, stat } = await import("node:fs/promises");
  const relativePaths: string[] = [];
  const visit = async (directory: string): Promise<void> => {
    for (const entry of await readdir(directory)) {
      const absolute = path.join(directory, entry);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (relative === "export-manifest.json") continue;
      if ((await stat(absolute)).isDirectory()) await visit(absolute);
      else relativePaths.push(relative);
    }
  };
  await visit(root);
  const files = [];
  for (const relativePath of relativePaths.sort()) {
    const content = await readFile(path.join(root, relativePath));
    files.push({
      relativePath,
      sha256: sha256(content),
      mediaType: relativePath.endsWith(".json") ? "application/json" : "text/plain",
      sanitized: true,
    });
  }
  await writeJson(path.join(root, "export-manifest.json"), { schemaVersion: "v0", files });
}

export async function createPassingCandidate(
  root: string,
  candidateCanary?: string,
  privateCaseDirectory = "enterprise-procurement-record-search",
): Promise<void> {
  const privateCase = path.join(process.cwd(), "validation/private", privateCaseDirectory);
  const [bundleText, configText, pageDocumentation, functionSource, mcpSource, mcpDocumentation, skillSource, workflowSource] = await Promise.all([
    readFile(path.join(privateCase, "capability-bundle.json"), "utf8"),
    readFile(path.join(privateCase, "mcp-tool/config.json"), "utf8"),
    readFile(path.join(privateCase, "PAGE.md"), "utf8"),
    readFile(path.join(privateCase, "function-core/index.mjs"), "utf8"),
    readFile(path.join(privateCase, "mcp-tool/index.mjs"), "utf8"),
    readFile(path.join(privateCase, "MCP.zh-CN.md"), "utf8"),
    readFile(path.join(privateCase, "SKILL.md"), "utf8"),
    optionalFile(path.join(privateCase, "workflow.json")),
  ]);
  const recordedBundle = JSON.parse(bundleText) as CapabilityBundle;
  const config = JSON.parse(configText) as McpConfig;
  const runtimeOrigin = config.allowedRuntimeOrigins[0];
  if (runtimeOrigin === undefined || config.tools.length !== recordedBundle.capabilities.length) {
    throw new Error("invalid fixture baseline");
  }
  const runtimeBundle = rewriteRuntimeOrigin(recordedBundle, runtimeOrigin);
  const runtimeBundleText = `${JSON.stringify(runtimeBundle, null, 2)}\n`;
  const bundleHash = sha256(runtimeBundleText);
  const candidateFunctionSource = `${rewriteSourceOrigin(functionSource, recordedBundle, runtimeOrigin)}${
    candidateCanary === undefined ? "" : `\n// ${candidateCanary}\n`
  }`;
  const candidateMcpSource = selfContainedMcpSource(rewriteSourceOrigin(mcpSource, recordedBundle, runtimeOrigin));

  await Promise.all([
    mkdir(path.join(root, "function-core"), { recursive: true }),
    mkdir(path.join(root, "mcp-tool"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(path.join(root, "capability-bundle.json"), runtimeBundleText, "utf8"),
    writeFile(path.join(root, "function-core/capability-bundle.json"), runtimeBundleText, "utf8"),
    writeFile(path.join(root, "function-core/index.mjs"), candidateFunctionSource, "utf8"),
    writeFile(path.join(root, "mcp-tool/index.mjs"), candidateMcpSource, "utf8"),
    writeFile(path.join(root, "MCP.zh-CN.md"), mcpDocumentation, "utf8"),
    writeFile(path.join(root, "PAGE.md"), pageDocumentation, "utf8"),
    writeFile(path.join(root, "SKILL.md"), skillSource, "utf8"),
    ...(workflowSource === undefined
      ? []
      : [writeFile(path.join(root, "workflow.json"), workflowSource, "utf8")]),
  ]);

  const capabilityDraftText = await writeJson(
    path.join(root, "capability-draft.json"),
    candidateCapabilityDraft(runtimeBundle),
  );
  const capabilityDraftHash = sha256(capabilityDraftText);
  const validationReceiptText = await writeJson(path.join(root, "function-core/validation-receipt.json"), {
    schemaVersion: "v1",
    capabilityDraftHash,
    bundleHash,
  });

  const generatedArtifactHashes: Record<string, string> = {
    "capability-bundle.json": bundleHash,
    "function-core/capability-bundle.json": bundleHash,
    "function-core/index.mjs": sha256(candidateFunctionSource),
    "function-core/validation-receipt.json": sha256(validationReceiptText),
    "mcp-tool/index.mjs": sha256(candidateMcpSource),
    "MCP.zh-CN.md": sha256(mcpDocumentation),
    "PAGE.md": sha256(pageDocumentation),
    "SKILL.md": sha256(skillSource),
    "capability-draft.json": capabilityDraftHash,
  };
  if (workflowSource !== undefined) generatedArtifactHashes["workflow.json"] = sha256(workflowSource);
  const preflightText = await writeJson(path.join(root, "preflight-report.json"), {
    schemaVersion: "v1",
    status: "passed",
    capabilityDraftHash,
    bundleHash,
    generatedArtifactHashes,
    checks: [
      { id: "bundle-schema", status: "passed" },
      { id: "function-exports", status: "passed" },
      { id: "mcp-tool-registration", status: "passed" },
      { id: "page-context", status: "passed" },
      { id: "skill-language", status: "passed" },
    ],
  });
  await writeJson(path.join(root, "approval-audit.json"), {
    schemaVersion: "v1",
    decision: "approved",
    preflightStatus: "passed",
    bundleHash,
    artifacts: [
      ...Object.entries(generatedArtifactHashes).map(([relativePath, hash]) => ({ relativePath, sha256: hash })),
      { relativePath: "preflight-report.json", sha256: sha256(preflightText) },
    ],
  });
  await writeJson(path.join(root, "live-verification.json"), {
    schemaVersion: "v1",
    status: "passed",
    isError: false,
    bundleHash,
    verifiedToolCount: runtimeBundle.capabilities.length,
    inputHash: sha256("fixture-live-input"),
    resultHash: sha256("fixture-live-result"),
  });
  await refreshCandidateManifest(root);
}
