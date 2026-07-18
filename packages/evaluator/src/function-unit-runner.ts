import { spawn } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CapabilitySchema,
  IndependentOperationSchema,
  type Capability,
  type IndependentOperation,
} from "./private-baseline.js";

export const FunctionUnitReason = Object.freeze({
  Passed: "PASSED",
  InvalidRuntime: "INVALID_RUNTIME",
  InvalidCandidate: "INVALID_CANDIDATE",
  InvalidOperation: "INVALID_OPERATION",
  InvalidVector: "INVALID_VECTOR",
  Timeout: "TIMEOUT",
  SandboxViolation: "SANDBOX_VIOLATION",
  ExecutionFailed: "EXECUTION_FAILED",
  RequestMismatch: "REQUEST_MISMATCH",
  OutputMismatch: "OUTPUT_MISMATCH",
  ProtocolError: "PROTOCOL_ERROR",
} as const);

export type FunctionUnitReason = typeof FunctionUnitReason[keyof typeof FunctionUnitReason];

export type FunctionUnitVector = Readonly<{
  id: string;
  capabilityId: string;
  input: Readonly<Record<string, unknown>>;
  responses: readonly Readonly<{
    stepId: string;
    status: number;
    body: unknown;
    networkError?: true | undefined;
  }>[];
  expected: Readonly<{
    kind: "return";
    output: unknown;
  }> | Readonly<{
    kind: "throw";
  }>;
}>;

type FunctionUnitRunCommon = Readonly<{
  candidateRoot: string;
  candidateSourcePath: string;
  vector: FunctionUnitVector;
  allowedOrigins: readonly string[];
  timeoutMs?: number;
}>;

export type FunctionUnitRunRequest = FunctionUnitRunCommon & (
  Readonly<{
    capability: Capability;
    operation?: never;
    functionExport: string;
  }> |
  Readonly<{
    /** @deprecated Use capability for multi-tool bundles. */
    operation: IndependentOperation;
    capability?: never;
    /** @deprecated Omission selects the legacy execute export. */
    functionExport?: string;
  }>
);

export type FunctionUnitResult = Readonly<{
  passed: boolean;
  reason: FunctionUnitReason;
}>;

type RequestTrace = Readonly<{
  method: string;
  url: string;
  headers: Readonly<Record<string, string>>;
  hasBody: boolean;
  body: string;
  bodyBase64?: string;
}>;

type ChildResult = Readonly<{
  kind: "result";
  trace: readonly RequestTrace[];
  hasOutput: boolean;
  output?: unknown;
}> | Readonly<{
  kind: "error";
  code: string;
  phase: "IMPORT" | "EXECUTE";
  trace: readonly RequestTrace[];
}>;

type MultipartFileExpectation = Readonly<{
  fieldName: string;
  fileName: string;
  mediaType: string;
  contentBase64: string;
}>;

type ExpectedRequest = RequestTrace & Readonly<{
  multipartFiles?: readonly MultipartFileExpectation[];
}>;
type FunctionUnitContract = Capability | IndependentOperation;

const CHILD_PROTOCOL_MARKER = "__WEB2SKILL_FUNCTION_UNIT_RESULT_V1__";
const DEFAULT_TIMEOUT_MS = 5_000;
const MAX_CHILD_OUTPUT_BYTES = 1024 * 1024;

// This source is evaluated by a fresh Node process. The protocol intentionally excludes
// the expected result and baseline operation: the candidate receives only its input and
// the mocked HTTP responses it could have observed from fetch.
const CHILD_SOURCE = String.raw`
import { writeSync } from "node:fs";
const marker = ${JSON.stringify(CHILD_PROTOCOL_MARKER)};
const originalExit = process.exit.bind(process);
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);

const emit = (value) => {
  let encoded;
  try {
    encoded = JSON.stringify(value);
  } catch {
    encoded = JSON.stringify({ kind: "error", code: "SERIALIZATION" });
  }
  writeSync(1, "\n" + marker + encoded + "\n");
};

let protocol;
try {
  protocol = JSON.parse(Buffer.concat(chunks).toString("utf8"));
} catch {
  emit({ kind: "error", code: "PROTOCOL" });
  originalExit(0);
}

const trace = [];
let responseIndex = 0;
const captureFetch = async (input, init) => {
  const request = new Request(input, init);
  const hasBody = request.body !== null;
  const bodyBytes = hasBody ? Buffer.from(await request.clone().arrayBuffer()) : Buffer.alloc(0);
  const body = bodyBytes.toString("utf8");
  trace.push({
    method: request.method,
    url: request.url,
    headers: Object.fromEntries(request.headers.entries()),
    hasBody,
    body,
    bodyBase64: bodyBytes.toString("base64"),
  });
  const mocked = protocol.responses[responseIndex++];
  if (mocked === undefined) {
    return new Response(JSON.stringify({ unavailable: true }), {
      status: 599,
      headers: { "content-type": "application/json" },
    });
  }
  if (mocked.networkError === true) {
    throw new TypeError("mocked network failure");
  }
  const noBody = mocked.status === 204 || mocked.status === 205 || mocked.status === 304;
  return new Response(noBody ? null : JSON.stringify(mocked.body), {
    status: mocked.status,
    headers: noBody ? undefined : { "content-type": "application/json" },
  });
};

Object.defineProperty(globalThis, "fetch", {
  value: captureFetch,
  configurable: false,
  writable: false,
});

let candidate;
try {
  candidate = await import(protocol.sourceUrl);
} catch (error) {
  emit({
    kind: "error",
    phase: "IMPORT",
    trace,
    code: error && typeof error === "object" && "code" in error ? String(error.code) : "RUNTIME",
  });
  originalExit(0);
}

const callable = candidate[protocol.functionExport];
if (typeof callable !== "function") {
  emit({ kind: "error", code: "MISSING_FUNCTION_EXPORT", phase: "IMPORT", trace });
} else {
  try {
    const output = await callable(protocol.input, Object.freeze({ fetch: captureFetch }));
    emit({
      kind: "result",
      trace,
      hasOutput: output !== undefined,
      ...(output === undefined ? {} : { output }),
    });
  } catch (error) {
    emit({
      kind: "error",
      phase: "EXECUTE",
      trace,
      code: error && typeof error === "object" && "code" in error ? String(error.code) : "RUNTIME",
    });
  }
}
originalExit(0);
`;

function result(passed: boolean, reason: FunctionUnitReason): FunctionUnitResult {
  return Object.freeze({ passed, reason });
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function isJsonRoundTrippable(value: unknown): boolean {
  try {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) return value === undefined;
    JSON.parse(encoded);
    return true;
  } catch {
    return false;
  }
}

function getNestedValue(value: unknown, segments: readonly string[]): unknown {
  let cursor = value;
  for (const segment of segments) {
    if (typeof cursor !== "object" || cursor === null) return undefined;
    cursor = (cursor as Record<string, unknown>)[segment];
  }
  return cursor;
}

function setNestedValue(target: Record<string, unknown>, segments: readonly string[], value: unknown): boolean {
  if (segments.length === 0) return false;
  let cursor = target;
  for (const segment of segments.slice(0, -1)) {
    const existing = cursor[segment];
    if (existing === undefined) {
      const created: Record<string, unknown> = {};
      cursor[segment] = created;
      cursor = created;
    } else if (typeof existing === "object" && existing !== null && !Array.isArray(existing)) {
      cursor = existing as Record<string, unknown>;
    } else {
      return false;
    }
  }
  const last = segments.at(-1);
  if (last === undefined) return false;
  cursor[last] = value;
  return true;
}

function normalizedUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
    url.searchParams.sort();
    return `${url.pathname}${url.search}`;
  } catch {
    return undefined;
  }
}

function normalizedHeaders(value: HeadersInit): Record<string, string> {
  return Object.fromEntries(new Headers(value).entries());
}

function bindingValue(
  source: IndependentOperation["steps"][number]["bindings"][number]["source"],
  input: Readonly<Record<string, unknown>>,
  outputs: ReadonlyMap<string, unknown>,
): unknown {
  return source.kind === "input"
    ? input[source.inputName]
    : getNestedValue(outputs.get(source.stepId), source.path);
}

function contractInputs(contract: FunctionUnitContract): Capability["inputs"] {
  return contract.inputs;
}

function contractSteps(contract: FunctionUnitContract): IndependentOperation["steps"] {
  if (!("implementation" in contract)) return contract.steps;
  if (contract.implementation.kind === "local") return [];
  return contract.implementation.steps;
}

function expectedRequests(
  contract: FunctionUnitContract,
  vector: FunctionUnitVector,
): readonly ExpectedRequest[] | undefined {
  const inputs = contractInputs(contract);
  const steps = contractSteps(contract);
  const outputs = new Map<string, unknown>();
  const requests: ExpectedRequest[] = [];

  for (let index = 0; index < vector.responses.length; index += 1) {
    const step = steps[index];
    const mocked = vector.responses[index];
    if (step === undefined || mocked === undefined || mocked.stepId !== step.stepId) return undefined;

    let urlText = step.url;
    const headers = new Headers(step.headers);
    let body = step.bodyTemplate === undefined
      ? undefined
      : structuredClone(step.bodyTemplate) as Record<string, unknown>;
    const multipartFiles = step.multipartFiles?.map((file) => {
      const fileName = vector.input[file.fileNameInput];
      const mediaType = vector.input[file.mediaTypeInput];
      const contentBase64 = vector.input[file.contentBase64Input];
      if (typeof fileName !== "string" || typeof mediaType !== "string" || typeof contentBase64 !== "string") return undefined;
      return { fieldName: file.fieldName, fileName, mediaType, contentBase64 };
    });
    if (multipartFiles?.some((file) => file === undefined)) return undefined;

    for (const binding of step.bindings) {
      const value = bindingValue(binding.source, vector.input, outputs);
      if (value === undefined) {
        const inputName = binding.source.kind === "input" ? binding.source.inputName : undefined;
        const optionalInput = inputName !== undefined &&
          inputs.find((input) => input.name === inputName)?.required === false;
        if (optionalInput && binding.location !== "path") continue;
        return undefined;
      }
      if (binding.location === "path") {
        const placeholder = `{${binding.path.join(".")}}`;
        if (!urlText.includes(placeholder)) return undefined;
        urlText = urlText.replaceAll(placeholder, encodeURIComponent(String(value)));
      } else if (binding.location === "query") {
        const url = new URL(urlText);
        if (binding.path.length === 1 && binding.path[0] === "*") {
          if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
          for (const [name, entry] of Object.entries(value)) {
            if (!["string", "number", "boolean"].includes(typeof entry) && !Array.isArray(entry)) return undefined;
            url.searchParams.set(name, Array.isArray(entry) ? entry.join(",") : String(entry));
          }
        } else {
          url.searchParams.set(binding.path.join("."), String(value));
        }
        urlText = url.href;
      } else if (binding.location === "header") {
        headers.set(binding.path.join("."), String(value));
      } else if (multipartFiles !== undefined) {
        continue;
      } else if (binding.path.length === 1 && binding.path[0] === "$") {
        body = structuredClone(value) as Record<string, unknown>;
      } else if (body === undefined || !setNestedValue(body, binding.path, value)) {
        return undefined;
      }
    }

    const url = normalizedUrl(urlText);
    if (url === undefined) return undefined;
    requests.push({
      method: step.method,
      url,
      headers: normalizedHeaders(headers),
      hasBody: body !== undefined || multipartFiles !== undefined,
      body: body === undefined ? "" : JSON.stringify(body),
      ...(multipartFiles === undefined ? {} : { multipartFiles: multipartFiles as MultipartFileExpectation[] }),
    });
    outputs.set(step.stepId, mocked.body);
  }
  return requests;
}

function valueMatchesDeclaration(value: unknown, type: Capability["inputs"][number]["type"]): boolean {
  if (type === "array") return Array.isArray(value);
  if (type === "object") return typeof value === "object" && value !== null && !Array.isArray(value);
  return typeof value === type;
}

function validVector(contract: FunctionUnitContract, vector: FunctionUnitVector): boolean {
  const inputs = contractInputs(contract);
  const steps = contractSteps(contract);
  if (typeof vector.expected !== "object" || vector.expected === null) return false;
  if (
    typeof vector.id !== "string" || vector.id.length === 0 ||
    typeof vector.capabilityId !== "string" || vector.capabilityId.length === 0 ||
    ("capabilityId" in contract && vector.capabilityId !== contract.capabilityId) ||
    vector.responses.length > steps.length ||
    (vector.expected.kind !== "return" && vector.expected.kind !== "throw")
  ) return false;
  if (typeof vector.input !== "object" || vector.input === null || Array.isArray(vector.input)) return false;
  const inputNames = new Set(inputs.map((declaration) => declaration.name));
  if (vector.expected.kind === "return") {
    if (Object.keys(vector.input).some((name) => !inputNames.has(name))) return false;
    if (vector.responses.length !== steps.length || vector.expected.output === undefined) return false;
    for (const declaration of inputs) {
      const value = vector.input[declaration.name];
      if (declaration.required && value === undefined) return false;
      if (value !== undefined && !valueMatchesDeclaration(value, declaration.type)) return false;
    }
  }
  return vector.responses.every((response, index) => {
    const step = steps[index];
    return step !== undefined && response.stepId === step.stepId &&
      Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 &&
      (response.networkError === undefined || response.networkError === true) &&
      (response.networkError !== true || vector.expected.kind === "throw") &&
      (vector.expected.kind === "throw" || step.successStatusCodes.includes(response.status)) &&
      response.body !== undefined &&
      isJsonRoundTrippable(response.body);
  }) && isJsonRoundTrippable(vector.input) &&
    (vector.expected.kind === "throw" || isJsonRoundTrippable(vector.expected.output));
}

function validContract(contract: FunctionUnitContract): boolean {
  return "capabilityId" in contract
    ? CapabilitySchema.safeParse(contract).success
    : IndependentOperationSchema.safeParse(contract).success;
}

function parsedMultipartFiles(actual: RequestTrace): readonly MultipartFileExpectation[] | undefined {
  const contentType = actual.headers["content-type"];
  const boundaryMatch = contentType?.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  const boundary = boundaryMatch?.[1] ?? boundaryMatch?.[2];
  if (boundary === undefined || actual.bodyBase64 === undefined) return undefined;
  const raw = Buffer.from(actual.bodyBase64, "base64").toString("latin1");
  const parts = raw.split(`--${boundary}`).slice(1, -1);
  const files: MultipartFileExpectation[] = [];
  for (let part of parts) {
    if (part.startsWith("\r\n")) part = part.slice(2);
    if (part.endsWith("\r\n")) part = part.slice(0, -2);
    const separator = part.indexOf("\r\n\r\n");
    if (separator < 0) return undefined;
    const headers = part.slice(0, separator).split("\r\n");
    const disposition = headers.find((line) => line.toLowerCase().startsWith("content-disposition:"));
    const mediaType = headers.find((line) => line.toLowerCase().startsWith("content-type:"))?.slice("content-type:".length).trim();
    const fieldName = disposition?.match(/(?:^|;)\s*name="([^"]*)"/i)?.[1];
    const fileName = disposition?.match(/(?:^|;)\s*filename="([^"]*)"/i)?.[1];
    if (fieldName === undefined || fileName === undefined || mediaType === undefined) return undefined;
    const content = Buffer.from(part.slice(separator + 4), "latin1");
    files.push({ fieldName, fileName, mediaType, contentBase64: content.toString("base64") });
  }
  return files;
}

function equalBody(expected: ExpectedRequest, actual: RequestTrace): boolean {
  if (expected.hasBody !== actual.hasBody) return false;
  if (!expected.hasBody) return true;
  if (expected.multipartFiles !== undefined) {
    return isDeepStrictEqual(expected.multipartFiles, parsedMultipartFiles(actual));
  }
  try {
    return isDeepStrictEqual(JSON.parse(expected.body) as unknown, JSON.parse(actual.body) as unknown);
  } catch {
    return expected.body === actual.body;
  }
}

function matchesRequests(
  expected: readonly ExpectedRequest[],
  actual: readonly RequestTrace[],
  allowedOrigins: ReadonlySet<string>,
): boolean {
  if (expected.length !== actual.length) return false;
  return expected.every((request, index) => {
    const observed = actual[index];
    if (observed === undefined) return false;
    let observedOrigin: string;
    try {
      observedOrigin = new URL(observed.url).origin;
    } catch {
      return false;
    }
    const observedHeaders = normalizedHeaders(observed.headers);
    const headersMatch = request.multipartFiles === undefined
      ? isDeepStrictEqual(request.headers, observedHeaders)
      : (() => {
          const contentType = observedHeaders["content-type"];
          if (contentType === undefined || !contentType.toLowerCase().startsWith("multipart/form-data;")) return false;
          const withoutContentType = { ...observedHeaders };
          delete withoutContentType["content-type"];
          return isDeepStrictEqual(request.headers, withoutContentType);
        })();
    return request.method === observed.method &&
      allowedOrigins.has(observedOrigin) &&
      request.url === normalizedUrl(observed.url) &&
      headersMatch &&
      equalBody(request, observed);
  });
}

function parseChildResult(stdout: string): ChildResult | undefined {
  const markerIndex = stdout.lastIndexOf(CHILD_PROTOCOL_MARKER);
  if (markerIndex < 0) return undefined;
  const line = stdout.slice(markerIndex + CHILD_PROTOCOL_MARKER.length).split("\n", 1)[0];
  if (line === undefined || line.length === 0) return undefined;
  try {
    const value = JSON.parse(line) as Partial<ChildResult>;
    if (!Array.isArray(value.trace)) return undefined;
    const traceIsValid = value.trace.every((entry) =>
      typeof entry === "object" && entry !== null &&
      typeof (entry as RequestTrace).method === "string" &&
      typeof (entry as RequestTrace).url === "string" &&
      typeof (entry as RequestTrace).headers === "object" && (entry as RequestTrace).headers !== null &&
      typeof (entry as RequestTrace).hasBody === "boolean" &&
      typeof (entry as RequestTrace).body === "string" &&
      ((entry as RequestTrace).bodyBase64 === undefined || typeof (entry as RequestTrace).bodyBase64 === "string"),
    );
    if (!traceIsValid) return undefined;
    if (
      value.kind === "error" && typeof value.code === "string" &&
      (value.phase === "IMPORT" || value.phase === "EXECUTE")
    ) return value as ChildResult;
    if (value.kind !== "result" || typeof value.hasOutput !== "boolean") return undefined;
    return value as ChildResult;
  } catch {
    return undefined;
  }
}

async function resolveCandidate(
  rootInput: string,
  sourcePath: string,
): Promise<Readonly<{ root: string; sourceUrl: string }> | undefined> {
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
    const resolvedSource = await realpath(absolute);
    if (!isInside(root, resolvedSource)) return undefined;
    return { root, sourceUrl: pathToFileURL(resolvedSource).href };
  } catch {
    return undefined;
  }
}

async function runChild(
  candidate: Readonly<{ root: string; sourceUrl: string }>,
  vector: FunctionUnitVector,
  functionExport: string,
  timeoutMs: number,
): Promise<Readonly<{ timedOut: boolean; overflow: boolean; stdout: string; exitCode: number | null }>> {
  const child = spawn(process.execPath, [
    "--permission",
    `--allow-fs-read=${candidate.root}`,
    "--input-type=module",
    "--eval",
    CHILD_SOURCE,
  ], {
    cwd: candidate.root,
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
  });

  let stdout = "";
  let outputBytes = 0;
  let overflow = false;
  let timedOut = false;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    outputBytes += Buffer.byteLength(chunk);
    if (outputBytes > MAX_CHILD_OUTPUT_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
      return;
    }
    stdout += chunk;
  });
  child.stderr.on("data", (chunk: Buffer) => {
    outputBytes += chunk.byteLength;
    if (outputBytes > MAX_CHILD_OUTPUT_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
    }
  });

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGKILL");
  }, timeoutMs);
  timer.unref();

  const payload = JSON.stringify({
    sourceUrl: candidate.sourceUrl,
    functionExport,
    input: vector.input,
    responses: vector.responses.map(({ status, body, networkError }) => ({ status, body, networkError })),
  });
  child.stdin.end(payload);

  const exitCode = await new Promise<number | null>((resolve) => {
    child.once("error", () => resolve(null));
    child.once("close", (code) => resolve(code));
  });
  clearTimeout(timer);
  return { timedOut, overflow, stdout, exitCode };
}

export async function runFunctionUnitTest(request: FunctionUnitRunRequest): Promise<FunctionUnitResult> {
  const major = Number.parseInt(process.versions.node.split(".")[0] ?? "", 10);
  if (!Number.isInteger(major) || major < 24) return result(false, FunctionUnitReason.InvalidRuntime);
  const contract = "capability" in request && request.capability !== undefined
    ? request.capability
    : request.operation;
  if (contract === undefined || !validContract(contract)) return result(false, FunctionUnitReason.InvalidOperation);
  if (!validVector(contract, request.vector)) return result(false, FunctionUnitReason.InvalidVector);
  const functionExport = request.functionExport ?? "execute";
  if (!/^[A-Za-z_$][A-Za-z0-9_$]{0,80}$/u.test(functionExport)) {
    return result(false, FunctionUnitReason.InvalidVector);
  }
  const allowedOrigins = new Set<string>();
  try {
    for (const originText of request.allowedOrigins) {
      const url = new URL(originText);
      if (url.origin !== originText || url.username !== "" || url.password !== "") {
        return result(false, FunctionUnitReason.InvalidVector);
      }
      allowedOrigins.add(originText);
    }
  } catch {
    return result(false, FunctionUnitReason.InvalidVector);
  }
  if (contractSteps(contract).length > 0 && allowedOrigins.size === 0) {
    return result(false, FunctionUnitReason.InvalidVector);
  }

  const timeoutMs = request.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 50 || timeoutMs > 30_000) {
    return result(false, FunctionUnitReason.InvalidVector);
  }
  const candidate = await resolveCandidate(request.candidateRoot, request.candidateSourcePath);
  if (candidate === undefined) return result(false, FunctionUnitReason.InvalidCandidate);

  let expected: readonly ExpectedRequest[] | undefined;
  try {
    expected = expectedRequests(contract, request.vector);
  } catch {
    return result(false, FunctionUnitReason.InvalidOperation);
  }
  if (expected === undefined) return result(false, FunctionUnitReason.InvalidVector);

  let child;
  try {
    child = await runChild(candidate, request.vector, functionExport, timeoutMs);
  } catch {
    return result(false, FunctionUnitReason.ProtocolError);
  }
  if (child.timedOut) return result(false, FunctionUnitReason.Timeout);
  if (child.overflow || child.exitCode !== 0) return result(false, FunctionUnitReason.ProtocolError);

  const observed = parseChildResult(child.stdout);
  if (observed === undefined) return result(false, FunctionUnitReason.ProtocolError);
  if (observed.kind === "error") {
    if (observed.code === "ERR_ACCESS_DENIED" || observed.code.startsWith("ERR_NETWORK_ACCESS_DENIED")) {
      return result(false, FunctionUnitReason.SandboxViolation);
    }
    if (observed.phase === "EXECUTE" && !matchesRequests(expected, observed.trace, allowedOrigins)) {
      return result(false, FunctionUnitReason.RequestMismatch);
    }
    if (request.vector.expected.kind === "throw" && observed.phase === "EXECUTE") {
      return result(true, FunctionUnitReason.Passed);
    }
    return result(false, FunctionUnitReason.ExecutionFailed);
  }
  if (!matchesRequests(expected, observed.trace, allowedOrigins)) return result(false, FunctionUnitReason.RequestMismatch);
  if (
    request.vector.expected.kind !== "return" || !observed.hasOutput ||
    !isDeepStrictEqual(observed.output, request.vector.expected.output)
  ) {
    return result(false, FunctionUnitReason.OutputMismatch);
  }
  return result(true, FunctionUnitReason.Passed);
}
