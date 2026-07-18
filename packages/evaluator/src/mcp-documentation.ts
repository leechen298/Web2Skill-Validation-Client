import type { Capability, CapabilityBundle } from "./private-baseline.js";

export type McpDocumentationReason =
  | "MCP_DOCUMENTATION_PASSED"
  | "MCP_DOCUMENTATION_MISSING"
  | "MCP_DOCUMENTATION_CONTENT_INCOMPLETE"
  | "MCP_DOCUMENTATION_TOOL_COVERAGE_INCOMPLETE"
  | "MCP_DOCUMENTATION_CALL_CONTRACT_INCOMPLETE"
  | "MCP_DOCUMENTATION_EXAMPLES_INCOMPLETE";

export type McpDocumentationDiagnostic = Readonly<{
  passed: boolean;
  reason: McpDocumentationReason;
  subjectIndex?: number;
}>;

function chineseCount(value: string): number {
  return value.match(/[\u3400-\u9fff]/gu)?.length ?? 0;
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function toolSection(markdown: string, toolName: string): string | undefined {
  const heading = new RegExp("^##\\s+[^\\n]*`" + escaped(toolName) + "`[^\\n]*$", "mu").exec(markdown);
  if (heading === null) return undefined;
  const start = heading.index + heading[0].length;
  const next = /^##\s+/mu.exec(markdown.slice(start));
  return markdown.slice(start, next === null ? undefined : start + next.index);
}

function toolSectionComplete(block: string, capability: Capability): boolean {
  if (chineseCount(block) < 75) return false;
  if (!/(?:用途|适用|调用时机|何时调用)/u.test(block)) return false;
  if (!/(?:入参|arguments|无入参|空对象)/u.test(block)) return false;
  if (!/(?:出参|输出|structuredContent)/u.test(block)) return false;
  if (!/(?:HTTP|GET|POST|本地|0 次请求|0 HTTP)/u.test(block)) return false;
  if (!/(?:失败|错误|拒绝|isError|Tool Execution Error)/u.test(block)) return false;
  if (!/(?:示例|"name"|调用：)/u.test(block)) return false;
  if (!/(?:handoff|交接|交给|传给|写入|独立调用|直接回答|结束)/iu.test(block)) return false;
  if (capability.inputs.length === 0 && !/(?:无入参|空对象|`\{\}`|必须为 `\{\}`)/u.test(block)) return false;
  if (capability.inputs.some((input) => !block.includes(`\`${input.name}\``))) return false;
  return capability.successRule.requiredOutputPaths.every((path) => {
    const leaf = path.at(-1);
    return leaf !== undefined && block.includes(`\`${leaf}\``);
  });
}

export function mcpDocumentationDiagnostic(
  markdown: string | undefined,
  bundle: CapabilityBundle,
): McpDocumentationDiagnostic {
  if (markdown === undefined) return { passed: false, reason: "MCP_DOCUMENTATION_MISSING" };
  const requiredTerms = [
    "tools/list",
    "tools/call",
    "title",
    "description",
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
  if (markdown.length < 8_000 || chineseCount(markdown) < 2_000 ||
    requiredTerms.some((term) => !markdown.includes(term)) ||
    (!markdown.includes("handoff") && !markdown.includes("交接"))) {
    return { passed: false, reason: "MCP_DOCUMENTATION_CONTENT_INCOMPLETE" };
  }
  for (let index = 0; index < bundle.capabilities.length; index += 1) {
    const block = toolSection(markdown, bundle.capabilities[index]!.toolName);
    if (block === undefined) {
      return { passed: false, reason: "MCP_DOCUMENTATION_TOOL_COVERAGE_INCOMPLETE", subjectIndex: index };
    }
    if (!toolSectionComplete(block, bundle.capabilities[index]!)) {
      return { passed: false, reason: "MCP_DOCUMENTATION_CALL_CONTRACT_INCOMPLETE", subjectIndex: index };
    }
  }
  const successfulEnvelope = /structuredContent[\s\S]{0,400}"status"[\s\S]{0,400}"data"/u.test(markdown);
  const errorEnvelope = /(?:"isError"\s*:\s*true|isError\s*=\s*true)[\s\S]{0,500}(?:content|错误|error)/iu.test(markdown);
  const callExamples = markdown.match(/"name"\s*:\s*"[a-z0-9_.-]+"[\s\S]{0,240}"arguments"\s*:/gu)?.length ?? 0;
  if (!successfulEnvelope || !errorEnvelope || callExamples < bundle.capabilities.length) {
    return { passed: false, reason: "MCP_DOCUMENTATION_EXAMPLES_INCOMPLETE" };
  }
  return { passed: true, reason: "MCP_DOCUMENTATION_PASSED" };
}

export function mcpDocumentationContract(markdown: string | undefined, bundle: CapabilityBundle): boolean {
  return mcpDocumentationDiagnostic(markdown, bundle).passed;
}
