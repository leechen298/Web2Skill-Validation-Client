import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { execute } from "../function-core/index.mjs";

const server = new McpServer({ name: "private-reference", version: "1.0.0" });
server.registerTool("create_procurement_request", { inputSchema: { input: z.record(z.string(), z.unknown()) } }, async ({ input }) => {
  if (process.env.WEB2SKILL_DRY_RUN === "1") return { structuredContent: { dryRun: true } };
  return { structuredContent: await execute(input) };
});
await server.connect(new StdioServerTransport());
