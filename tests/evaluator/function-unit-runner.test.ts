import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  FunctionUnitReason,
  runFunctionUnitTest,
  type FunctionUnitVector,
} from "../../packages/evaluator/src/function-unit-runner.js";
import type { Capability, IndependentOperation } from "../../packages/evaluator/src/private-baseline.js";

const operation: IndependentOperation = {
  schemaVersion: "v0",
  recordingId: "recording-private",
  name: "read_record",
  description: "private unit operation",
  authentication: "none",
  inputs: [
    { name: "category", description: "category", type: "string", required: true, evidenceRefs: ["private:input"] },
    { name: "limit", description: "limit", type: "number", required: true, evidenceRefs: ["private:input"] },
  ],
  steps: [
    {
      stepId: "list",
      method: "GET",
      authentication: "none",
      url: "http://validation.invalid/api/records?view=active",
      headers: { accept: "application/json" },
      bindings: [
        { source: { kind: "input", inputName: "category" }, location: "query", path: ["category"] },
        { source: { kind: "input", inputName: "limit" }, location: "query", path: ["limit"] },
      ],
      successStatusCodes: [200],
      evidenceRefs: ["private:list"],
    },
    {
      stepId: "detail",
      method: "POST",
      authentication: "none",
      url: "http://validation.invalid/api/records/{recordId}",
      headers: { "content-type": "application/json" },
      bodyTemplate: { request: { category: "" } },
      bindings: [
        { source: { kind: "prior_response", stepId: "list", path: ["items", "0", "id"] }, location: "path", path: ["recordId"] },
        { source: { kind: "input", inputName: "category" }, location: "body", path: ["request", "category"] },
        { source: { kind: "input", inputName: "limit" }, location: "header", path: ["x-result-limit"] },
      ],
      successStatusCodes: [200],
      evidenceRefs: ["private:detail"],
    },
  ],
  outputStepId: "detail",
  successRule: {
    kind: "http_status_and_output",
    outputRequired: true,
    forbiddenOutputKeys: ["error"],
    requiredOutputPaths: [["status"], ["data"]],
    evidenceRefs: ["private:success"],
  },
  sideEffect: "read",
  evidenceRefs: ["private:operation"],
};

const vector: FunctionUnitVector = {
  id: "V001",
  capabilityId: "read-record",
  input: { category: "approved", limit: 2 },
  responses: [
    { stepId: "list", status: 200, body: { items: [{ id: "record/1" }] } },
    { stepId: "detail", status: 200, body: { record: { id: "record/1" } } },
  ],
  expected: { kind: "return", output: { status: "success", data: { record: { id: "record/1" } } } },
};

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map(async (directory) => {
    await import("node:fs/promises").then(({ rm }) => rm(directory, { recursive: true, force: true }));
  }));
});

async function candidate(source: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "web2skill-function-unit-"));
  temporaryDirectories.push(root);
  await writeFile(path.join(root, "index.mjs"), source, "utf8");
  return root;
}

function request(root: string, sourcePath = "index.mjs") {
  return {
    candidateRoot: root,
    candidateSourcePath: sourcePath,
    operation,
    vector,
    allowedOrigins: ["http://127.0.0.1:4391"],
    timeoutMs: 1_500,
  } as const;
}

const passingSource = `
export async function execute(input, context = {}) {
  const first = await context.fetch(
    new URL("http://127.0.0.1:4391/api/records?limit=" + input.limit + "&category=" + input.category + "&view=active"),
    { method: "GET", headers: { accept: "application/json" } },
  );
  const listed = await first.json();
  const second = await fetch(
    "http://127.0.0.1:4391/api/records/" + encodeURIComponent(listed.items[0].id),
    {
      method: "POST",
      headers: { "x-result-limit": String(input.limit), "content-type": "application/json" },
      body: JSON.stringify({ request: { category: input.category } }),
    },
  );
  return { status: "success", data: await second.json() };
}
`;

describe("function core unit runner", () => {
  test("runs a candidate with context.fetch and global fetch and checks the exact observable contract", async () => {
    const root = await candidate(passingSource);
    const outcome = await runFunctionUnitTest(request(root));

    expect(outcome).toEqual({ passed: true, reason: FunctionUnitReason.Passed });
    expect(Object.keys(outcome)).toEqual(["passed", "reason"]);
  });

  test("keeps the expected return outside the candidate child protocol and checks the {status,data} result in the host", async () => {
    const root = await candidate(passingSource.replace(
      "return { status: \"success\", data: await second.json() };",
      "await second.json(); return { status: \"success\", data: globalThis.expectedOutput };",
    ));

    await expect(runFunctionUnitTest(request(root))).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.OutputMismatch,
    });
  });

  test.each([
    ["method", (source: string) => source.replace("method: \"POST\"", "method: \"PUT\"")],
    ["URL path", (source: string) => source.replace("/api/records/\" + encodeURIComponent", "/api/other/\" + encodeURIComponent")],
    ["headers", (source: string) => source.replace("String(input.limit), \"content-type\"", "\"99\", \"content-type\"")],
    ["JSON body", (source: string) => source.replace("category: input.category", "category: \"wrong\"")],
  ])("rejects a request %s mismatch without exposing trace", async (_label, mutate) => {
    const root = await candidate(mutate(passingSource));
    const outcome = await runFunctionUnitTest(request(root));

    expect(outcome).toEqual({ passed: false, reason: FunctionUnitReason.RequestMismatch });
    expect(Object.keys(outcome)).toEqual(["passed", "reason"]);
  });

  test("rejects a matching path/query request sent to an unapproved origin", async () => {
    const root = await candidate(passingSource.replaceAll("http://127.0.0.1:4391", "https://evil.invalid"));
    await expect(runFunctionUnitTest(request(root))).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.RequestMismatch,
    });
  });

  test.each([
    ["filesystem reads outside the candidate root", `
import { readFile } from "node:fs/promises";
export async function execute() {
  await readFile(${JSON.stringify(path.join(os.tmpdir(), "outside-candidate-secret"))}, "utf8");
}
`],
    ["filesystem writes", `
import { writeFile } from "node:fs/promises";
export async function execute() { await writeFile("created.txt", "denied", "utf8"); }
`],
    ["child processes", `
import { execFile } from "node:child_process";
export async function execute() {
  await new Promise((resolve, reject) => execFile(process.execPath, ["--version"], (error) => error ? reject(error) : resolve()));
}
`],
    ["worker threads", `
import { Worker } from "node:worker_threads";
export async function execute() {
  const worker = new Worker("", { eval: true });
  await new Promise((resolve, reject) => { worker.once("exit", resolve); worker.once("error", reject); });
}
`],
    ["network sockets", `
import http from "node:http";
export async function execute() {
  await new Promise((resolve, reject) => {
    const request = http.get("http://127.0.0.1:9", resolve);
    request.once("error", reject);
  });
}
`],
  ])("denies %s in the candidate child", async (_label, source) => {
    const root = await candidate(source);

    await expect(runFunctionUnitTest(request(root))).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.SandboxViolation,
    });
  });

  test("terminates a candidate that exceeds the configured timeout", async () => {
    const root = await candidate("export async function execute() { await new Promise(() => setInterval(() => {}, 1_000)); }");

    await expect(runFunctionUnitTest({ ...request(root), timeoutMs: 100 })).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.Timeout,
    });
  });

  test("accepts a missing-input throw before any request", async () => {
    const root = await candidate(`
export async function execute(input) {
  if (typeof input.category !== "string") throw new Error("invalid input");
  return { status: "unexpected", data: null };
}
`);
    const missingInputVector: FunctionUnitVector = {
      id: "V002-missing-input",
      capabilityId: "read-record",
      input: { limit: 2 },
      responses: [],
      expected: { kind: "throw" },
    };

    await expect(runFunctionUnitTest({ ...request(root), vector: missingInputVector })).resolves.toEqual({
      passed: true,
      reason: FunctionUnitReason.Passed,
    });
  });

  test("accepts a non-success response that stops the request chain and throws", async () => {
    const root = await candidate(`
export async function execute(input, context) {
  const response = await context.fetch(
    "http://127.0.0.1:4391/api/records?view=active&category=" + input.category + "&limit=" + input.limit,
    { method: "GET", headers: { accept: "application/json" } },
  );
  if (response.status !== 200) throw new Error("request failed");
  throw new Error("unexpected continuation");
}
`);
    const stoppedVector: FunctionUnitVector = {
      id: "V003-upstream-failure",
      capabilityId: "read-record",
      input: vector.input,
      responses: [{ stepId: "list", status: 503, body: { unavailable: true } }],
      expected: { kind: "throw" },
    };

    await expect(runFunctionUnitTest({ ...request(root), vector: stoppedVector })).resolves.toEqual({
      passed: true,
      reason: FunctionUnitReason.Passed,
    });
  });

  test("rejects an automatic retry after a non-success response", async () => {
    const root = await candidate(`
export async function execute(input, context) {
  const url = "http://127.0.0.1:4391/api/records?view=active&category=" + input.category + "&limit=" + input.limit;
  const init = { method: "GET", headers: { accept: "application/json" } };
  const first = await context.fetch(url, init);
  if (first.status !== 200) await context.fetch(url, init);
  throw new Error("request failed");
}
`);
    const noRetryVector: FunctionUnitVector = {
      id: "V004-no-retry",
      capabilityId: "read-record",
      input: vector.input,
      responses: [{ stepId: "list", status: 503, body: { unavailable: true } }],
      expected: { kind: "throw" },
    };

    await expect(runFunctionUnitTest({ ...request(root), vector: noRetryVector })).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.RequestMismatch,
    });
  });

  test("accepts a transport failure only when the candidate stops without retrying", async () => {
    const stoppedRoot = await candidate(`
export async function execute(input, context) {
  await context.fetch(
    "http://127.0.0.1:4391/api/records?view=active&category=" + input.category + "&limit=" + input.limit,
    { method: "GET", headers: { accept: "application/json" } },
  );
}
`);
    const retryRoot = await candidate(`
export async function execute(input, context) {
  const url = "http://127.0.0.1:4391/api/records?view=active&category=" + input.category + "&limit=" + input.limit;
  const init = { method: "GET", headers: { accept: "application/json" } };
  try {
    await context.fetch(url, init);
  } catch {
    await context.fetch(url, init);
  }
  throw new Error("request failed");
}
`);
    const networkFailureVector: FunctionUnitVector = {
      id: "V005-network-failure",
      capabilityId: "read-record",
      input: vector.input,
      responses: [{ stepId: "list", status: 200, body: { items: [] }, networkError: true }],
      expected: { kind: "throw" },
    };

    await expect(runFunctionUnitTest({ ...request(stoppedRoot), vector: networkFailureVector })).resolves.toEqual({
      passed: true,
      reason: FunctionUnitReason.Passed,
    });
    await expect(runFunctionUnitTest({ ...request(retryRoot), vector: networkFailureVector })).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.RequestMismatch,
    });
  });

  test("rejects traversal source paths and malformed response vectors before execution", async () => {
    const root = await candidate(passingSource);
    await expect(runFunctionUnitTest(request(root, "../index.mjs"))).resolves.toEqual({
      passed: false,
      reason: FunctionUnitReason.InvalidCandidate,
    });
    await expect(runFunctionUnitTest({
      ...request(root),
      vector: { ...vector, responses: [...vector.responses].reverse() },
    })).resolves.toEqual({ passed: false, reason: FunctionUnitReason.InvalidVector });
  });

  test("invokes a named local capability with structured JSON input and no HTTP responses", async () => {
    const root = await candidate(`
export function listLocalOptions(input) {
  return { filters: input.filters, tags: input.tags, options: [{ label: "本地选项", value: "local" }] };
}
export function execute() { throw new Error("legacy export must not be called"); }
`);
    const localCapability: Capability = {
      capabilityId: "list-local-options",
      toolName: "list_local_options",
      functionExport: "listLocalOptions",
      description: "Return stable local options",
      authentication: "none",
      inputs: [
        { name: "filters", description: "structured filters", type: "object", required: true, evidenceRefs: ["private:filters"] },
        { name: "tags", description: "tag values", type: "array", required: true, evidenceRefs: ["private:tags"] },
      ],
      implementation: { kind: "local" },
      successRule: {
        kind: "output",
        outputRequired: true,
        forbiddenOutputKeys: ["error"],
        requiredOutputPaths: [["options"]],
        evidenceRefs: ["private:output"],
      },
      sideEffect: "read",
      evidenceRefs: ["private:local"],
    };
    const localVector: FunctionUnitVector = {
      id: "V006-local-options",
      capabilityId: "list-local-options",
      input: { filters: { active: true }, tags: ["preferred", "local"] },
      responses: [],
      expected: {
        kind: "return",
        output: {
          filters: { active: true },
          tags: ["preferred", "local"],
          options: [{ label: "本地选项", value: "local" }],
        },
      },
    };

    await expect(runFunctionUnitTest({
      candidateRoot: root,
      candidateSourcePath: "index.mjs",
      capability: localCapability,
      functionExport: "listLocalOptions",
      vector: localVector,
      allowedOrigins: [],
      timeoutMs: 1_500,
    })).resolves.toEqual({ passed: true, reason: FunctionUnitReason.Passed });
  });
});
