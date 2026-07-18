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

const readAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

function outputSchema(requiredDataField: string) {
  const described = (type: string, description: string) => ({ type, description });
  const liveData = {
    type: "object",
    properties: { [requiredDataField]: described("array", `Returned ${requiredDataField}`) },
    required: [requiredDataField],
    additionalProperties: false,
  };
  const dryRunData = {
    type: "object",
    properties: {
      dryRun: described("boolean", "Whether this is a dry run"),
      validatedInput: described("object", "Validated Tool input"),
      operationPolicy: described("object", "Operation policy summary"),
      operationSummary: described("object", "Operation execution summary"),
    },
    required: ["dryRun", "validatedInput", "operationPolicy", "operationSummary"],
    additionalProperties: false,
  };
  return {
    type: "object",
    properties: {
      status: described("number", "Application status code"),
      data: { description: "Business output or dry-run receipt", anyOf: [liveData, dryRunData] },
    },
    required: ["status", "data"],
    additionalProperties: false,
  };
}

const readRecordDescription = "面向记录管理业务，用于在用户需要查看已审核记录时查询记录列表；关键入参为记录类别 category 和最大返回数量 limit。执行一次只读 GET HTTP 请求，返回 items 记录摘要，记录 ID 可传给详情 Tool。该调用只读、幂等且无外部副作用。";
const listOptionsDescription = "面向记录管理业务，用于在用户需要构造记录筛选条件前列出可用选项；无入参。能力从本地稳定配置读取，执行零次 HTTP 请求，返回 options 选项集合，选中的值可作为查询 Tool 的 category 入参。该调用只读、幂等且无外部副作用。";

const readRecordTool = {
  name: "read_record",
  title: "记录管理：查询已审核记录",
  description: readRecordDescription,
  inputSchema: {
    type: "object",
    properties: {
      category: { type: "string", description: "Record category" },
      limit: { type: "number", description: "Maximum result count" },
    },
    required: ["category", "limit"],
    additionalProperties: false,
  },
  outputSchema: outputSchema("items"),
  annotations: readAnnotations,
} as const;

const listOptionsTool = {
  name: "list_options",
  title: "记录管理：列出可用筛选选项",
  description: listOptionsDescription,
  inputSchema: { type: "object", properties: {}, required: [], additionalProperties: false },
  outputSchema: outputSchema("options"),
  annotations: readAnnotations,
} as const;

const readRecordToolText = JSON.stringify(readRecordTool);
const listOptionsToolText = JSON.stringify(listOptionsTool);

function request(root: string, timeoutMs = 1_500) {
  return {
    candidateRoot: root,
    candidateSourcePath: "server.mjs",
    protocolVersion: "2025-11-25",
    tools: [{
      toolName: "read_record",
      expectedDefinition: {
        description: readRecordTool.description,
        inputFields: [
          { name: "category", description: "Record category", type: "string", required: true },
          { name: "limit", description: "Maximum result count", type: "number", required: true },
        ],
        requiredOutputPaths: [["items"]],
        annotations: readAnnotations,
      },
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
        expectedDefinition: {
          description: listOptionsTool.description,
          inputFields: [],
          requiredOutputPaths: [["options"]],
          annotations: readAnnotations,
        },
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
    send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } } });
  } else if (message.method === "notifications/initialized") {
    initialized = true;
  } else if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools: [${readRecordToolText}] } });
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
        structuredContent: { status: 200, data: {
          dryRun: initialized && environmentIsMinimal,
          validatedInput: message.params.arguments,
          operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
          operationSummary: { stepCount: 2, methods: ["GET", "POST"], targetOrigins: ["http://127.0.0.1:4391"], attachmentCount: 0 },
        } },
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
    send({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "fixture", version: "1" } } });
  } else if (message.method === "notifications/initialized") {
    initialized = true;
  } else if (message.method === "tools/list") {
    send({ jsonrpc: "2.0", id: message.id, result: { tools: [
      ${listOptionsToolText},
      ${readRecordToolText},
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
        structuredContent: { status: 200, data: {
          dryRun: initialized && environmentIsMinimal,
          validatedInput: args,
          operationPolicy: { authentication: "none", sideEffect: "read", readOnly: true, automaticRetry: false },
          operationSummary: isOptions
            ? { stepCount: 0, methods: [], targetOrigins: [], attachmentCount: 0 }
            : { stepCount: 2, methods: ["GET", "POST"], targetOrigins: ["http://127.0.0.1:4391"], attachmentCount: 0 },
        } },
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
      `tools: [${readRecordToolText}]`,
      `tools: [{ name: "wrong_tool" }, ${readRecordToolText}]`,
    ));

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolListMismatch,
    });
  });

  test("locates a missing discovery entry by private tool ordinal", async () => {
    const root = await candidate(multiToolServerSource.replace(
      `      ${listOptionsToolText},\n`,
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
      `      ${readRecordToolText},`,
      `      ${readRecordToolText},\n      ${readRecordToolText},`,
    ));

    await expect(runMcpProtocolProbe(multiToolRequest(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.ToolListMismatch,
    });
  });

  test.each([
    ["empty title", McpProtocolReason.ToolDefinitionMismatch, (source: string) => source.replace(JSON.stringify(readRecordTool.title), '""')],
    ["non-business title", McpProtocolReason.ToolDefinitionMismatch, (source: string) => source.replace(JSON.stringify(readRecordTool.title), '"Read records"')],
    ["short description", McpProtocolReason.ToolDefinitionMismatch, (source: string) => source.replace(JSON.stringify(readRecordDescription), '"read"')],
    ["long but semantically vague description", McpProtocolReason.ToolDefinitionMismatch, (source: string) => source.replace(
      JSON.stringify(readRecordDescription),
      JSON.stringify("记录管理业务提供丰富的相关信息说明，帮助用户理解记录内容和可用能力。".repeat(5)),
    )],
    ["missing input field description", McpProtocolReason.InputSchemaMismatch, (source: string) => source.replace('"description":"Record category"', '"description":""')],
    ["incorrect required fields", McpProtocolReason.InputSchemaMismatch, (source: string) => source.replace('"required":["category","limit"]', '"required":["category"]')],
    ["open input object", McpProtocolReason.InputSchemaMismatch, (source: string) => source.replace('"additionalProperties":false', '"additionalProperties":true')],
    ["missing output schema", McpProtocolReason.OutputSchemaMismatch, (source: string) => source.replace('"outputSchema":', '"removedOutputSchema":')],
    ["missing required business output", McpProtocolReason.OutputSchemaMismatch, (source: string) => source.replaceAll('"items"', '"records"')],
    ["incorrect annotations", McpProtocolReason.AnnotationsMismatch, (source: string) => source.replace('"readOnlyHint":true', '"readOnlyHint":false')],
  ])("rejects tools/list metadata with %s", async (_label, expectedReason, mutate) => {
    const mutated = mutate(serverSource);
    expect(mutated).not.toBe(serverSource);
    const root = await candidate(mutated);

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: expectedReason,
      subjectIndex: 0,
    });
  });

  test("accepts the MCP 2025-11-25 explicit draft-07 schema form", async () => {
    const explicitDraftSeven = serverSource
      .replace('"inputSchema":{"type":', '"inputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":')
      .replace('"outputSchema":{"type":', '"outputSchema":{"$schema":"http://json-schema.org/draft-07/schema#","type":');
    expect(explicitDraftSeven).not.toBe(serverSource);
    const root = await candidate(explicitDraftSeven);

    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: true,
      reason: McpProtocolReason.Passed,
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

  test("rejects a JSON-RPC protocol error used for a correctable Tool input error", async () => {
    const root = await candidate(serverSource.replace(
      'send({ jsonrpc: "2.0", id: message.id, result: { isError: true } });',
      'send({ jsonrpc: "2.0", id: message.id, error: { code: -32602, message: "invalid business input" } });',
    ));
    await expect(runMcpProtocolProbe(request(root))).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.InvalidInputErrorMismatch,
      subjectIndex: 0,
    });
  });

  test("rejects a probe configured for a superseded protocol version", async () => {
    const root = await candidate(serverSource);
    await expect(runMcpProtocolProbe({ ...request(root), protocolVersion: "2025-06-18" as never })).resolves.toEqual({
      passed: false,
      reason: McpProtocolReason.InvalidInput,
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
