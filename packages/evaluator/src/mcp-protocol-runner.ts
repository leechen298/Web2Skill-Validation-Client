import { spawn } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";

export const McpProtocolReason = Object.freeze({
  Passed: "PASSED",
  InvalidRuntime: "INVALID_RUNTIME",
  InvalidCandidate: "INVALID_CANDIDATE",
  InvalidInput: "INVALID_INPUT",
  Timeout: "TIMEOUT",
  OutputLimit: "OUTPUT_LIMIT",
  SandboxViolation: "SANDBOX_VIOLATION",
  ProcessFailed: "PROCESS_FAILED",
  ProtocolError: "PROTOCOL_ERROR",
  ToolListMismatch: "TOOL_LIST_MISMATCH",
  ToolDefinitionMismatch: "TOOL_DEFINITION_MISMATCH",
  InputSchemaMismatch: "INPUT_SCHEMA_MISMATCH",
  OutputSchemaMismatch: "OUTPUT_SCHEMA_MISMATCH",
  AnnotationsMismatch: "ANNOTATIONS_MISMATCH",
  ToolCallMismatch: "TOOL_CALL_MISMATCH",
  DryRunFlagMismatch: "DRY_RUN_FLAG_MISMATCH",
  ValidatedInputMismatch: "VALIDATED_INPUT_MISMATCH",
  PolicyMismatch: "POLICY_MISMATCH",
  OperationSummaryMismatch: "OPERATION_SUMMARY_MISMATCH",
  InvalidInputAccepted: "INVALID_INPUT_ACCEPTED",
  InvalidInputErrorMismatch: "INVALID_INPUT_ERROR_MISMATCH",
} as const);

export type McpProtocolReason = typeof McpProtocolReason[keyof typeof McpProtocolReason];

export type McpProtocolExpectedDryRun = Readonly<{
  operationPolicy: Readonly<{
    authentication: "none" | "cookie_session" | "runtime_context" | "cookie_and_runtime_context";
    sideEffect: "read" | "create" | "update" | "delete";
    readOnly: boolean;
    automaticRetry: boolean;
  }>;
  operationSummary: Readonly<{
    stepCount: number;
    methods: readonly string[];
    targetOrigins: readonly string[];
    attachmentCount: number;
  }>;
}>;

export type McpProtocolToolProbe = Readonly<{
  toolName: string;
  expectedDefinition: Readonly<{
    description: string;
    inputFields: readonly Readonly<{
      name: string;
      description: string;
      type: "string" | "number" | "boolean" | "object" | "array";
      required: boolean;
    }>[];
    requiredOutputPaths: readonly (readonly string[])[];
    annotations: Readonly<{
      readOnlyHint: boolean;
      destructiveHint: boolean;
      idempotentHint: boolean;
      openWorldHint: boolean;
    }>;
  }>;
  input: Readonly<Record<string, unknown>>;
  invalidInputs: readonly Readonly<Record<string, unknown>>[];
  expectedDryRun: McpProtocolExpectedDryRun;
}>;

export type McpProtocolRunRequest = Readonly<{
  candidateRoot: string;
  candidateSourcePath: string;
  protocolVersion: "2025-11-25";
  tools: readonly McpProtocolToolProbe[];
  additionalReadRoots?: readonly string[];
  timeoutMs?: number;
}>;

export type McpProtocolResult = Readonly<{
  passed: boolean;
  reason: McpProtocolReason;
  subjectIndex?: number;
}>;

const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_OUTPUT_BYTES = 1024 * 1024;
const MAX_PROTOCOL_MESSAGES = 128;

type JsonRpcMessage = Readonly<{
  jsonrpc?: unknown;
  id?: unknown;
  method?: unknown;
  result?: unknown;
  error?: unknown;
}>;

function result(passed: boolean, reason: McpProtocolReason, subjectIndex?: number): McpProtocolResult {
  return Object.freeze(subjectIndex === undefined ? { passed, reason } : { passed, reason, subjectIndex });
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function isJsonRoundTrippable(value: unknown): boolean {
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) return false;
    JSON.parse(encoded);
    return true;
  } catch {
    return false;
  }
}

function validToolProbe(value: unknown): value is McpProtocolToolProbe {
  if (!jsonObject(value)) return false;
  const expectedDefinition = value.expectedDefinition;
  const expectedAnnotations = jsonObject(expectedDefinition) ? expectedDefinition.annotations : undefined;
  return (
    typeof value.toolName === "string" &&
    /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value.toolName) &&
    jsonObject(expectedDefinition) &&
    typeof expectedDefinition.description === "string" && expectedDefinition.description.trim() !== "" &&
    Array.isArray(expectedDefinition.inputFields) &&
    expectedDefinition.inputFields.every((field) =>
      jsonObject(field) && typeof field.name === "string" && field.name !== "" &&
      typeof field.description === "string" && field.description.trim() !== "" &&
      ["string", "number", "boolean", "object", "array"].includes(String(field.type)) &&
      typeof field.required === "boolean"
    ) &&
    new Set(expectedDefinition.inputFields.map((field) => field.name)).size === expectedDefinition.inputFields.length &&
    Array.isArray(expectedDefinition.requiredOutputPaths) &&
    expectedDefinition.requiredOutputPaths.every((outputPath) =>
      Array.isArray(outputPath) && outputPath.length > 0 && outputPath.every((segment) => typeof segment === "string" && segment !== "")
    ) &&
    jsonObject(expectedAnnotations) &&
    ["readOnlyHint", "destructiveHint", "idempotentHint", "openWorldHint"].every(
      (name) => typeof expectedAnnotations[name] === "boolean",
    ) &&
    jsonObject(value.input) && isJsonRoundTrippable(value.input) &&
    Array.isArray(value.invalidInputs) &&
    value.invalidInputs.every((input) => jsonObject(input) && isJsonRoundTrippable(input)) &&
    isJsonRoundTrippable(value.expectedDryRun)
  );
}

async function resolveCandidate(
  rootInput: string,
  sourcePath: string,
): Promise<Readonly<{ root: string; source: string }> | undefined> {
  if (path.isAbsolute(sourcePath) || ![".js", ".mjs"].includes(path.extname(sourcePath))) return undefined;
  const segments = sourcePath.split(/[\\/]/u);
  if (segments.some((segment) => segment === "" || segment === "." || segment === "..")) return undefined;
  try {
    const rootStat = await lstat(rootInput);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) return undefined;
    const root = await realpath(rootInput);
    const absolute = path.resolve(root, ...segments);
    const sourceStat = await lstat(absolute);
    if (!sourceStat.isFile() || sourceStat.isSymbolicLink()) return undefined;
    const source = await realpath(absolute);
    if (!isInside(root, source)) return undefined;
    return { root, source };
  } catch {
    return undefined;
  }
}

function jsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function validResponse(message: JsonRpcMessage, id: number): message is JsonRpcMessage & { result: unknown } {
  return message.jsonrpc === "2.0" && message.id === id && message.error === undefined && "result" in message;
}

function stringSetEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && new Set(left).size === left.length &&
    left.every((value) => right.includes(value));
}

function schemaTypes(schema: Record<string, unknown>): readonly string[] {
  if (typeof schema.type === "string") return [schema.type];
  if (Array.isArray(schema.type) && schema.type.every((value) => typeof value === "string")) return schema.type;
  return [];
}

function schemaBranches(schema: Record<string, unknown>): readonly Record<string, unknown>[] {
  for (const keyword of ["oneOf", "anyOf"] as const) {
    const value = schema[keyword];
    if (Array.isArray(value) && value.every(jsonObject)) return value;
  }
  return [schema];
}

function schemaHasRequiredPath(schema: Record<string, unknown>, requiredPath: readonly string[]): boolean {
  if (requiredPath.length === 0) return true;
  return schemaBranches(schema).some((branch) => {
    if (!schemaTypes(branch).includes("object") || !jsonObject(branch.properties)) return false;
    const [head, ...tail] = requiredPath;
    if (head === undefined || !Array.isArray(branch.required) || !branch.required.includes(head)) return false;
    const property = branch.properties[head];
    if (!jsonObject(property)) return false;
    return tail.length === 0 || schemaHasRequiredPath(property, tail);
  });
}

function validInputSchema(
  value: unknown,
  expectedFields: McpProtocolToolProbe["expectedDefinition"]["inputFields"],
): boolean {
  if (!jsonObject(value) || value.type !== "object" || value.additionalProperties !== false) return false;
  const properties = value.properties === undefined ? {} : value.properties;
  if (!jsonObject(properties)) return false;
  const expectedNames = expectedFields.map((field) => field.name);
  if (!stringSetEqual(Object.keys(properties), expectedNames)) return false;
  const required = value.required === undefined ? [] : value.required;
  if (!Array.isArray(required) || !required.every((name) => typeof name === "string")) return false;
  if (!stringSetEqual(required, expectedFields.filter((field) => field.required).map((field) => field.name))) return false;
  return expectedFields.every((field) => {
    const property = properties[field.name];
    const types = jsonObject(property) ? schemaTypes(property) : [];
    return jsonObject(property) && typeof property.description === "string" && property.description.trim() !== "" &&
      (types.includes(field.type) || field.type === "number" && types.includes("integer"));
  });
}

function validOutputSchema(value: unknown, requiredOutputPaths: readonly (readonly string[])[]): boolean {
  if (!jsonObject(value) || value.type !== "object" || value.additionalProperties !== false ||
    !jsonObject(value.properties) || !stringSetEqual(Object.keys(value.properties), ["status", "data"]) ||
    !Array.isArray(value.required) || !value.required.every((name) => typeof name === "string") ||
    !stringSetEqual(value.required, ["status", "data"])) return false;
  const status = value.properties.status;
  const data = value.properties.data;
  if (!jsonObject(status) || !schemaBranches(status).some((branch) =>
    schemaTypes(branch).some((type) => type === "number" || type === "integer")
  ) ||
    typeof status.description !== "string" || status.description.trim() === "" ||
    !jsonObject(data) || typeof data.description !== "string" || data.description.trim() === "") return false;
  const dataBranches = schemaBranches(data);
  if (dataBranches.length < 2 || dataBranches.some((branch) =>
    !schemaTypes(branch).includes("object") || branch.additionalProperties !== false
  )) return false;
  const dryRunPaths = [["dryRun"], ["validatedInput"], ["operationPolicy"], ["operationSummary"]] as const;
  if (!dryRunPaths.every((outputPath) => schemaHasRequiredPath(data, outputPath))) return false;
  return requiredOutputPaths.every((outputPath) => schemaHasRequiredPath(data, outputPath));
}

function validateToolDefinition(
  value: Record<string, unknown>,
  expected: McpProtocolToolProbe["expectedDefinition"],
): McpProtocolReason {
  const title = typeof value.title === "string" ? value.title.trim() : "";
  const description = typeof value.description === "string" ? value.description.trim() : "";
  const titleParts = title.split(/[：:]/u).map((part) => part.trim());
  const titleDomain = titleParts[0] ?? "";
  const titleActionObject = titleParts[1] ?? "";
  const chineseCount = (text: string): number => [...text.matchAll(/[\u3400-\u9fff]/gu)].length;
  const titleDiscoverable =
    titleParts.length === 2 &&
    chineseCount(titleDomain) >= 2 &&
    chineseCount(titleActionObject) >= 4 &&
    /(列出|查询|读取|获取|搜索|检索|创建|提交|上传|校验|验证|生成|更新|删除|组合)/u.test(titleActionObject);
  const descriptionDiscoverable =
    description.length >= 110 &&
    chineseCount(description) >= 60 &&
    description.includes(titleDomain) &&
    /(用于|面向)/u.test(description) &&
    /(调用|检索前|需要|查看|构造|仅当|仅在)/u.test(description) &&
    /(无入参|输入|入参)/u.test(description) &&
    /(返回|输出)/u.test(description) &&
    /(交给|传给|写入|作为|可用于|来自)/u.test(description) &&
    /(HTTP|GET|POST|本地)/u.test(description) &&
    /(副作用|只读|写入|创建|非幂等)/u.test(description);
  if (!titleDiscoverable || !descriptionDiscoverable || description === String(value.name) || description === title) {
    return McpProtocolReason.ToolDefinitionMismatch;
  }
  if (!validInputSchema(value.inputSchema, expected.inputFields)) return McpProtocolReason.InputSchemaMismatch;
  if (!validOutputSchema(value.outputSchema, expected.requiredOutputPaths)) return McpProtocolReason.OutputSchemaMismatch;
  if (!jsonObject(value.annotations) || !isDeepStrictEqual(value.annotations, expected.annotations)) {
    return McpProtocolReason.AnnotationsMismatch;
  }
  return McpProtocolReason.Passed;
}

function validateToolList(
  value: unknown,
  expectedTools: readonly McpProtocolToolProbe[],
): Readonly<{ valid: true }> | Readonly<{ valid: false; reason?: McpProtocolReason; subjectIndex?: number }> {
  if (!jsonObject(value) || !Array.isArray(value.tools)) return { valid: false };
  const actualNames: string[] = [];
  for (const tool of value.tools) {
    if (!jsonObject(tool) || typeof tool.name !== "string") return { valid: false };
    actualNames.push(tool.name);
  }
  const actualNameSet = new Set(actualNames);
  const missingIndex = expectedTools.findIndex((expected) => !actualNameSet.has(expected.toolName));
  if (missingIndex >= 0) return { valid: false, reason: McpProtocolReason.ToolListMismatch, subjectIndex: missingIndex };
  if (actualNameSet.size !== actualNames.length || actualNames.length !== expectedTools.length) {
    return { valid: false, reason: McpProtocolReason.ToolListMismatch };
  }
  for (const [subjectIndex, expected] of expectedTools.entries()) {
    const tool = value.tools.find((candidate) => jsonObject(candidate) && candidate.name === expected.toolName);
    if (!jsonObject(tool)) return { valid: false, reason: McpProtocolReason.ToolListMismatch, subjectIndex };
    const reason = validateToolDefinition(tool, expected.expectedDefinition);
    if (reason !== McpProtocolReason.Passed) return { valid: false, reason, subjectIndex };
  }
  return { valid: true };
}

function validToolCall(
  value: unknown,
  input: Readonly<Record<string, unknown>>,
  expected: McpProtocolExpectedDryRun,
): McpProtocolReason {
  if (!jsonObject(value) || value.isError === true || !jsonObject(value.structuredContent) ||
    value.structuredContent.status !== 200 || !jsonObject(value.structuredContent.data)) {
    return McpProtocolReason.ToolCallMismatch;
  }
  const data = value.structuredContent.data;
  if (data.dryRun !== true) return McpProtocolReason.DryRunFlagMismatch;
  if (!isDeepStrictEqual(data.validatedInput, input)) {
    return McpProtocolReason.ValidatedInputMismatch;
  }
  if (!isDeepStrictEqual(data.operationPolicy, expected.operationPolicy)) {
    return McpProtocolReason.PolicyMismatch;
  }
  if (!isDeepStrictEqual(data.operationSummary, expected.operationSummary)) {
    return McpProtocolReason.OperationSummaryMismatch;
  }
  return McpProtocolReason.Passed;
}

export async function runMcpProtocolProbe(request: McpProtocolRunRequest): Promise<McpProtocolResult> {
  const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
  if (!Number.isInteger(major) || major < 24) return result(false, McpProtocolReason.InvalidRuntime);
  if (request.protocolVersion !== "2025-11-25") return result(false, McpProtocolReason.InvalidInput);
  const tools = request.tools;
  if (
    !Array.isArray(tools) ||
    tools.some((tool) => !validToolProbe(tool)) ||
    new Set(tools.map((tool) => tool.toolName)).size !== tools.length
  ) return result(false, McpProtocolReason.InvalidInput);
  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 30_000) {
    return result(false, McpProtocolReason.InvalidInput);
  }

  const candidate = await resolveCandidate(request.candidateRoot, request.candidateSourcePath);
  if (candidate === undefined) return result(false, McpProtocolReason.InvalidCandidate);
  const additionalReadRoots: string[] = [];
  try {
    if ((request.additionalReadRoots?.length ?? 0) > 4) return result(false, McpProtocolReason.InvalidInput);
    for (const rootInput of request.additionalReadRoots ?? []) {
      const stat = await lstat(rootInput);
      if (!stat.isDirectory() || stat.isSymbolicLink()) return result(false, McpProtocolReason.InvalidInput);
      additionalReadRoots.push(await realpath(rootInput));
    }
  } catch {
    return result(false, McpProtocolReason.InvalidInput);
  }

  return await new Promise<McpProtocolResult>((resolve) => {
    const bootstrap = `data:text/javascript,${encodeURIComponent(`
for (const key of Object.keys(process.env)) {
  if (key !== "WEB2SKILL_DRY_RUN") delete process.env[key];
}
`)}`;
    const child = spawn(process.execPath, [
      "--permission",
      `--allow-fs-read=${candidate.root}`,
      ...additionalReadRoots.map((root) => `--allow-fs-read=${root}`),
      "--import",
      bootstrap,
      candidate.source,
    ], {
      cwd: candidate.root,
      env: { WEB2SKILL_DRY_RUN: "1" },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let settled = false;
    let expectedTermination = false;
    let timedOut = false;
    let overflow = false;
    let outputBytes = 0;
    let stdoutBuffer = "";
    let stderr = "";
    let messageCount = 0;
    let stage: "INITIALIZE" | "LIST" | "CALL" | "INVALID" = "INITIALIZE";
    let toolIndex = 0;
    let invalidInputIndex = 0;
    let pendingRequestId = 2;

    const finish = (outcome: McpProtocolResult): void => {
      if (settled) return;
      settled = true;
      expectedTermination = true;
      clearTimeout(timer);
      child.kill("SIGKILL");
      resolve(outcome);
    };

    const write = (message: unknown): void => {
      if (settled || child.stdin.destroyed) return;
      child.stdin.write(`${JSON.stringify(message)}\n`);
    };

    const currentTool = (): McpProtocolToolProbe | undefined => tools[toolIndex];
    const activeSubjectIndex = (): number | undefined =>
      (stage === "CALL" || stage === "INVALID") && currentTool() !== undefined ? toolIndex : undefined;
    const protocolFailure = (): void => finish(result(
      false,
      McpProtocolReason.ProtocolError,
      activeSubjectIndex(),
    ));
    const writeValidInput = (): void => {
      const tool = currentTool();
      if (tool === undefined) {
        finish(result(true, McpProtocolReason.Passed));
        return;
      }
      pendingRequestId += 1;
      write({
        jsonrpc: "2.0",
        id: pendingRequestId,
        method: "tools/call",
        params: { name: tool.toolName, arguments: tool.input },
      });
    };
    const writeInvalidInput = (): void => {
      const tool = currentTool();
      if (tool === undefined) {
        finish(result(true, McpProtocolReason.Passed));
        return;
      }
      const invalidInput = tool.invalidInputs[invalidInputIndex];
      if (invalidInput === undefined) {
        toolIndex += 1;
        invalidInputIndex = 0;
        stage = "CALL";
        writeValidInput();
        return;
      }
      pendingRequestId += 1;
      write({
        jsonrpc: "2.0",
        id: pendingRequestId,
        method: "tools/call",
        params: { name: tool.toolName, arguments: invalidInput },
      });
    };

    const consume = (message: JsonRpcMessage): void => {
      if (stage === "INITIALIZE") {
        if (
          !validResponse(message, 1) || !jsonObject(message.result) ||
          message.result.protocolVersion !== request.protocolVersion
        ) return protocolFailure();
        stage = "LIST";
        write({ jsonrpc: "2.0", method: "notifications/initialized", params: {} });
        write({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
        return;
      }
      if (stage === "LIST") {
        if (!validResponse(message, 2)) return protocolFailure();
        const listValidation = validateToolList(message.result, tools);
        if (!listValidation.valid) {
          finish(result(false, listValidation.reason ?? McpProtocolReason.ToolListMismatch, listValidation.subjectIndex));
          return;
        }
        stage = "CALL";
        writeValidInput();
        return;
      }
      if (stage === "CALL") {
        const tool = currentTool();
        if (tool === undefined || !validResponse(message, pendingRequestId)) return protocolFailure();
        const callReason = validToolCall(message.result, tool.input, tool.expectedDryRun);
        if (callReason !== McpProtocolReason.Passed) {
          finish(result(false, callReason, toolIndex));
          return;
        }
        stage = "INVALID";
        writeInvalidInput();
        return;
      }
      if (message.jsonrpc !== "2.0" || message.id !== pendingRequestId) return protocolFailure();
      if (message.error !== undefined) {
        finish(result(false, McpProtocolReason.InvalidInputErrorMismatch, toolIndex));
        return;
      }
      if (!jsonObject(message.result) || message.result.isError !== true) {
        finish(result(false, McpProtocolReason.InvalidInputAccepted, toolIndex));
        return;
      }
      invalidInputIndex += 1;
      writeInvalidInput();
    };

    const timer = setTimeout(() => {
      timedOut = true;
      finish(result(false, McpProtocolReason.Timeout, activeSubjectIndex()));
    }, timeoutMs);
    timer.unref();

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      if (settled) return;
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > MAX_OUTPUT_BYTES) {
        overflow = true;
        finish(result(false, McpProtocolReason.OutputLimit, activeSubjectIndex()));
        return;
      }
      stdoutBuffer += chunk;
      while (stdoutBuffer.includes("\n") && !settled) {
        const newline = stdoutBuffer.indexOf("\n");
        const line = stdoutBuffer.slice(0, newline).trim();
        stdoutBuffer = stdoutBuffer.slice(newline + 1);
        if (line.length === 0) continue;
        messageCount += 1;
        if (messageCount > MAX_PROTOCOL_MESSAGES) return protocolFailure();
        try {
          const parsed = JSON.parse(line) as unknown;
          if (!jsonObject(parsed)) return protocolFailure();
          if (parsed.id === undefined && typeof parsed.method === "string") continue;
          consume(parsed);
        } catch {
          return protocolFailure();
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (settled) return;
      outputBytes += Buffer.byteLength(chunk);
      if (outputBytes > MAX_OUTPUT_BYTES) {
        overflow = true;
        finish(result(false, McpProtocolReason.OutputLimit, activeSubjectIndex()));
        return;
      }
      if (stderr.length < 16_384) stderr += chunk.slice(0, 16_384 - stderr.length);
    });
    child.stdin.on("error", () => undefined);
    child.once("error", () => {
      if (!settled) finish(result(false, McpProtocolReason.ProcessFailed, activeSubjectIndex()));
    });
    child.once("close", (code) => {
      if (settled || expectedTermination || timedOut || overflow) return;
      clearTimeout(timer);
      if (stderr.includes("ERR_ACCESS_DENIED") || stderr.includes("ERR_NETWORK_ACCESS_DENIED")) {
        finish(result(false, McpProtocolReason.SandboxViolation, activeSubjectIndex()));
      } else {
        finish(result(
          false,
          code === 0 ? McpProtocolReason.ProtocolError : McpProtocolReason.ProcessFailed,
          activeSubjectIndex(),
        ));
      }
    });

    write({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: request.protocolVersion,
        capabilities: {},
        clientInfo: { name: "validation-probe", version: "1" },
      },
    });
  });
}
