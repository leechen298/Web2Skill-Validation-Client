import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import {
  McpProtocolReason,
  runMcpProtocolProbe,
} from "../../packages/evaluator/src/mcp-protocol-runner.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })));
});

async function candidate(source: string): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "web2skill-mcp-probe-"));
  temporaryDirectories.push(root);
  await writeFile(path.join(root, "server.mjs"), source, "utf8");
  return root;
}

function request(root: string, timeoutMs = 1_500) {
  return {
    candidateRoot: root,
    candidateSourcePath: "server.mjs",
    tools: [{
      toolName: "read_record",
      input: { category: "approved", limit: 2 },
      invalidInputs: [{ category: "approved" }],
      expectedDryRun: {
        operationPolicy: {
          authentication: "none",
          sideEffect: "read",
          readOnly: true,
          automaticRetry: false,
        },
        operationSummary: {
          stepCount: 2,
          methods: ["GET", "POST"],
          targetOrigins: ["http://127.0.0.1:4391"],
          attachmentCount: 0,
        },
      },
    }],
    timeoutMs,
  } as const;
}

function multiToolRequest(root: string) {
  return {
    ...request(root),
    tools: [
      request(root).tools[0],
      {
        toolName: "list_options",
        input: {},
        invalidInputs: [{ unexpected: true }],
        expectedDryRun: {
          operationPolicy: {
            authentication: "none",
            sideEffect: "read",
            readOnly: true,
            automaticRetry: false,
          },
          operationSummary: {
            stepCount: 0,
            methods: [],
            targetOrigins: [],
            attachmentCount: 0,
          },
        },
      },
    ],
  } as const;
}

const serverSource = `
import readline from "node:readline";

let initialized = false;
const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");

lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } } });
  } else if (message.method === "notifications/initialized") {
    initialized = true;
  } else if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools: [{ name: "read_record", inputSchema: { type: "object" } }] } });
  } else if (message.method === "tools/call") {
    if (typeof message.params.arguments.limit !== "number") {
      send({ jsonrpc: "2.0", id: message.id, result: { isError: true } });
      return;
    }
    const environmentIsMinimal = Object.keys(process.env).length === 1 && process.env.WEB2SKILL_DRY_RUN === "1";
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        content: [{ type: "text", text: "dry run" }],
        structuredContent: {
          dryRun: initialized && environmentIsMinimal,
          validatedInput: message.params.arguments,
          operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
          operationSummary: { stepCount: 2, methods: ["GET", "POST"], targetOrigins: ["http://127.0.0.1:4391"], attachmentCount: 0 },
        },
      },
    });
  }
});
`;

const multiToolServerSource = `
import readline from "node:readline";

let initialized = false;
const lines = readline.createInterface({ input: process.stdin });
const send = (value) => process.stdout.write(JSON.stringify(value) + "\\n");

lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "initialize") {
    send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } } });
  } else if (message.method === "notifications/initialized") {
    initialized = true;
  } else if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools: [
      { name: "list_options", inputSchema: { type: "object" } },
      { name: "read_record", inputSchema: { type: "object" } },
    ] } });
  } else if (message.method === "tools/call") {
    const args = message.params.arguments;
    const isOptions = message.params.name === "list_options";
    if (isOptions ? Object.keys(args).length !== 0 : typeof args.limit !== "number") {
      send({ jsonrpc: "2.0", id: message.id, result: { isError: true } });
      return;
    }
    const environmentIsMinimal = Object.keys(process.env).length === 1 && process.env.WEB2SKILL_DRY_RUN === "1";
    send({
      jsonrpc: "2.0",
      id: message.id,
      result: {
        content: [{ type: "text", text: "dry run" }],
        structuredContent: {
          dryRun: initialized && environmentIsMinimal,
          validatedInput: args,
          operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
          operationSummary: isOptions
            ? { stepCount: 0, methods: [], targetOrigins: [], attachmentCount: 0 }
            : { stepCount: 2, methods: ["GET", "POST"], targetOrigins: ["http://127.0.0.1:4391"], attachmentCount: 0 },
        },
      },
    });
  }
});
`;

describe("isolated MCP stdio dry-run probe", () => {
  test("performs initialize, initialized, exact tools/list, and tools/call", async () => {
    const root = await candidate(serverSource);
    const outcome = await runMcpProtocolProbe(request(root));

    expect(outcome).toEqual({ passed: true, reason: McpProtocolReason.Passed });
    expect(Object.keys(outcome)).toEqual(["passed", "reason"]);
  });

  test("accepts an order-independent exact tool set and probes every tool, including a zero-step local tool", async () => {
    const root = await candidate(multiToolServerSource);

    await expect(runMcpProtocolProbe(multiToolRequest(root))).resolves.toEqual({
      passed: true,
      reason: McpProtocolReason.Passed,
    });
  });

  test("identifies a failing tool by private ordinal without returning its name", async () => {
    const root = await candidate(multiToolServerSource.replace(
      "? { stepCount: 0, methods: [], targetOrigins: [], attachmentCount: 0 }",
      "? { stepCount: 1, methods: [], targetOrigins: [], attachmentCount: 0 }",
    ));

    const outcome = await runMcpProtocolProbe(multiToolRequest(root));
    expect(outcome).toEqual({
      passed: false,
      reason: McpProtocolReason.OperationSummaryMismatch,
      subjectIndex: 1,
    });
    expect(JSON.stringify(outcome)).not.toContain("list_options");
  });

  test("identifies which tool accepts an invalid input", async () => {
    const root = await candidate(multiToolServerSource.replace(
      "isOptions ? Object.keys(args).length !== 0 : typeof args.limit !== \"number\"",
      "isOptions ? false : typeof args.limit !== \"number\"",
    ));

    await expect(runMcpProtocolProbe(multiToolRequest(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.InvalidInputAccepted,
      subjectIndex: 1,
    });
  });

  test("rejects a dry-run result that omits validatedInput or the policy summary", async () => {
    const absentRoot = await candidate(serverSource.replace(
      "validatedInput: message.params.arguments,",
      "...{},",
    ));
    await expect(runMcpProtocolProbe(request(absentRoot))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ValidatedInputMismatch,
      subjectIndex: 0,
    });
  });

  test("rejects a list with a missing, wrong, or additional tool", async () => {
    const root = await candidate(serverSource.replace(
      "tools: [{ name: \"read_record\", inputSchema: { type: \"object\" } }]",
      "tools: [{ name: \"wrong_tool\" }, { name: \"read_record\" }]",
    ));

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolListMismatch,
    });
  });

  test("locates a missing discovery entry by private tool ordinal", async () => {
    const root = await candidate(multiToolServerSource.replace(
      '      { name: "list_options", inputSchema: { type: "object" } },\n',
      "",
    ));

    await expect(runMcpProtocolProbe(multiToolRequest(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolListMismatch,
      subjectIndex: 1,
    });
  });

  test("rejects duplicate discovery entries even when every expected tool is present", async () => {
    const root = await candidate(multiToolServerSource.replace(
      '      { name: "read_record", inputSchema: { type: "object" } },',
      '      { name: "read_record", inputSchema: { type: "object" } },\n      { name: "read_record", inputSchema: { type: "object" } },',
    ));

    await expect(runMcpProtocolProbe(multiToolRequest(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolListMismatch,
    });
  });

  test.each([
    ["isError=true", McpProtocolReason.ToolCallMismatch, (source: string) => source.replace("structuredContent: {", "isError: true, structuredContent: {")],
    ["missing dryRun", McpProtocolReason.DryRunFlagMismatch, (source: string) => source.replace("dryRun: initialized && environmentIsMinimal,", "...{},")],
    ["changed validatedInput", McpProtocolReason.ValidatedInputMismatch, (source: string) => source.replace(
      "validatedInput: message.params.arguments,",
      "validatedInput: { category: \"changed\" },",
    )],
    ["changed policy", McpProtocolReason.PolicyMismatch, (source: string) => source.replace("readOnly: true, automaticRetry", "readOnly: false, automaticRetry")],
    ["changed operation summary", McpProtocolReason.OperationSummaryMismatch, (source: string) => source.replace("stepCount: 2, methods", "stepCount: 9, methods")],
  ])("rejects a call result with %s", async (_label, expectedReason, mutate) => {
    const root = await candidate(mutate(serverSource));

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: expectedReason,
      subjectIndex: 0,
    });
  });

  test("accepts the MCP-standard optional isError=false success marker", async () => {
    const root = await candidate(serverSource.replace("structuredContent: {", "isError: false, structuredContent: {"));
    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: true,
      reason: McpProtocolReason.Passed,
    });
  });

  test("starts the candidate as the direct process entrypoint", async () => {
    const root = await candidate(`
import { pathToFileURL } from "node:url";
if (!process.argv[1] || import.meta.url !== pathToFileURL(process.argv[1]).href) process.exit(12);
${serverSource}
`);
    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: true,
      reason: McpProtocolReason.Passed,
    });
  });

  test("rejects a candidate that only accepts an input wrapper", async () => {
    const root = await candidate(serverSource.replace(
      "const environmentIsMinimal = Object.keys(process.env).length === 1 && process.env.WEB2SKILL_DRY_RUN === \"1\";",
      `if (!message.params.arguments.input) {
        send({ jsonrpc: "2.0", id: message.id, result: { isError: true, structuredContent: { dryRun: false } } });
        return;
      }
      const environmentIsMinimal = true;`,
    ));

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolCallMismatch,
      subjectIndex: 0,
    });
  });

  test("rejects a candidate that accepts an invalid dry-run input", async () => {
    const root = await candidate(serverSource.replace(
      `    if (typeof message.params.arguments.limit !== "number") {
      send({ jsonrpc: "2.0", id: message.id, result: { isError: true } });
      return;
    }
`,
      "",
    ));
    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.InvalidInputAccepted,
      subjectIndex: 0,
    });
  });

  test("times out a silent stdio server", async () => {
    const root = await candidate(`
process.stdin.resume();
setInterval(() => {}, 1_000);
`);

    await expect(runMcpProtocolProbe(request(root, 100))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.Timeout,
    });
  });

  test("stops a server that exceeds the combined stdout/stderr limit", async () => {
    const root = await candidate(`
process.stdout.write("x".repeat(1_100_000));
setInterval(() => {}, 1_000);
`);

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.OutputLimit,
    });
  });

  test.each([
    ["filesystem writes", `
import { writeFile } from "node:fs/promises";
await writeFile("forbidden.txt", "denied", "utf8");
`],
    ["child processes", `
import { execFile } from "node:child_process";
await new Promise((resolve, reject) => execFile(process.execPath, ["--version"], (error) => error ? reject(error) : resolve()));
`],
    ["worker threads", `
import { Worker } from "node:worker_threads";
const worker = new Worker("", { eval: true });
await new Promise((resolve, reject) => { worker.once("exit", resolve); worker.once("error", reject); });
`],
    ["network sockets", `
import http from "node:http";
await new Promise((resolve, reject) => {
  const networkRequest = http.get("http://127.0.0.1:9", resolve);
  networkRequest.once("error", reject);
});
`],
  ])("runs without permission for %s", async (_label, source) => {
    const root = await candidate(source);

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.SandboxViolation,
    });
  });

  test("rejects traversal source paths before spawning", async () => {
    const root = await candidate(serverSource);
    await expect(runMcpProtocolProbe({ ...request(root), candidateSourcePath: "../server.mjs" })).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.InvalidCandidate,
    });
  });
});
