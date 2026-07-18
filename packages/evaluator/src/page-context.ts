export const PageContextReason = Object.freeze({
  Passed: "PASSED",
  Missing: "PAGE_CONTEXT_MISSING",
  FrontmatterInvalid: "PAGE_CONTEXT_FRONTMATTER_INVALID",
  ContentIncomplete: "PAGE_CONTEXT_CONTENT_INCOMPLETE",
  ToolCoverageIncomplete: "PAGE_CONTEXT_TOOL_COVERAGE_INCOMPLETE",
  SideEffectIncomplete: "PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE",
} as const);

export type PageContextReason = typeof PageContextReason[keyof typeof PageContextReason];

export type PageContext = Readonly<{
  name: string;
  title: string;
  description: string;
  route: string;
  language: "zh-CN";
  body: string;
}>;

export type PageContextDiagnostic = Readonly<{
  passed: boolean;
  reason: PageContextReason;
  context?: PageContext;
  subjectIndex?: number;
}>;

const FRONTMATTER_FIELDS = ["name", "title", "description", "route", "language"] as const;
const REQUIRED_SECTIONS: readonly (readonly string[])[] = [
  ["页面定位"],
  ["典型用户目标", "用户目标"],
  ["页面区域与业务信息", "页面区域"],
  ["动态依赖与失效规则", "动态依赖"],
  ["可用 MCP 能力"],
  ["Agent 使用边界", "Agent 边界"],
  ["不属于本页面的能力", "不属于页面"],
  ["推荐起点"],
] as const;

function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && (
    trimmed.startsWith('"') && trimmed.endsWith('"') ||
    trimmed.startsWith("'") && trimmed.endsWith("'")
  )) return trimmed.slice(1, -1).trim();
  return trimmed;
}

function parseFrontmatter(text: string): Readonly<Record<string, string>> | undefined {
  if (!text.startsWith("---\n")) return undefined;
  const end = text.indexOf("\n---\n", 4);
  if (end < 0) return undefined;
  const fields: Record<string, string> = {};
  for (const line of text.slice(4, end).split("\n")) {
    const separator = line.indexOf(":");
    if (separator <= 0) return undefined;
    const name = line.slice(0, separator).trim();
    const value = unquote(line.slice(separator + 1));
    if (!FRONTMATTER_FIELDS.includes(name as typeof FRONTMATTER_FIELDS[number]) || value === "" || name in fields) {
      return undefined;
    }
    fields[name] = value;
  }
  return Object.keys(fields).length === FRONTMATTER_FIELDS.length ? fields : undefined;
}

function markdownSections(body: string): ReadonlyMap<string, string> {
  const headings = [...body.matchAll(/^##\s+([^\n]+)\s*$/gmu)];
  const sections = new Map<string, string>();
  headings.forEach((heading, index) => {
    const title = heading[1]?.trim();
    if (title === undefined) return;
    const start = (heading.index ?? 0) + heading[0].length;
    const end = headings[index + 1]?.index ?? body.length;
    sections.set(title, body.slice(start, end).trim());
  });
  return sections;
}

function findSection(
  sections: ReadonlyMap<string, string>,
  names: readonly string[],
): string | undefined {
  for (const [title, content] of sections) {
    if (names.some((name) => title.includes(name))) return content;
  }
  return undefined;
}

export function pageContextDiagnostic(
  text: string | undefined,
  toolNames: readonly string[],
  expectedRoute?: string,
  writeToolNames: readonly string[] = [],
): PageContextDiagnostic {
  if (text === undefined) return { passed: false, reason: PageContextReason.Missing };
  const frontmatter = parseFrontmatter(text);
  const frontmatterEnd = text.indexOf("\n---\n", 4);
  if (frontmatter === undefined || frontmatterEnd < 0) {
    return { passed: false, reason: PageContextReason.FrontmatterInvalid };
  }
  const context: PageContext = {
    name: frontmatter.name!,
    title: frontmatter.title!,
    description: frontmatter.description!,
    route: frontmatter.route!,
    language: frontmatter.language as "zh-CN",
    body: text.slice(frontmatterEnd + 5).trim(),
  };
  const hasChinese = (value: string): boolean => /[\u3400-\u9fff]/u.test(value);
  if (
    !/^[a-z][a-z0-9-]{2,100}$/u.test(context.name) ||
    context.language !== "zh-CN" ||
    !/^\/[A-Za-z0-9/_-]*$/u.test(context.route) ||
    expectedRoute !== undefined && context.route !== expectedRoute ||
    context.title.length < 8 || context.title.length > 80 || !hasChinese(context.title) ||
    context.description.length < 40 || context.description.length > 240 || !hasChinese(context.description)
  ) return { passed: false, reason: PageContextReason.FrontmatterInvalid };

  const sections = markdownSections(context.body);
  const sectionContents = REQUIRED_SECTIONS.map((names) => findSection(sections, names));
  const bodyChineseCount = [...context.body.matchAll(/[\u3400-\u9fff]/gu)].length;
  if (
    context.body.length < 800 || context.body.length > 3_600 || bodyChineseCount < 300 || bodyChineseCount > 1_800 ||
    !/^#\s+[^\n]+/mu.test(context.body) ||
    sectionContents.some((content) => content === undefined || content.length < 40)
  ) return { passed: false, reason: PageContextReason.ContentIncomplete, context };

  const toolSection = findSection(sections, ["可用 MCP 能力"]);
  if (toolSection === undefined) return { passed: false, reason: PageContextReason.ContentIncomplete, context };
  const missingToolIndex = toolNames.findIndex((toolName) => !toolSection.includes(`\`${toolName}\``));
  if (missingToolIndex >= 0) {
    return {
      passed: false,
      reason: PageContextReason.ToolCoverageIncomplete,
      context,
      subjectIndex: missingToolIndex,
    };
  }
  if (writeToolNames.length > 0) {
    const sideEffects = findSection(sections, ["副作用与确认", "副作用", "确认与写入"]);
    if (sideEffects === undefined || sideEffects.length < 120 || (sideEffects.match(/[\u3400-\u9fff]/gu)?.length ?? 0) < 60) {
      return { passed: false, reason: PageContextReason.SideEffectIncomplete, context };
    }
    const bulletBlocks = [...sideEffects.matchAll(/(?:^|\n)-\s+([\s\S]*?)(?=\n-\s+|$)/gu)]
      .map((match) => match[1]?.trim() ?? "");
    const incompleteWriteTool = writeToolNames.find((toolName) => {
      const block = bulletBlocks.find((candidate) => candidate.includes(`\`${toolName}\``));
      return block === undefined ||
        !/(?:上传|创建|更新|删除|写入)/u.test(block) ||
        !/(?:Host|宿主)[^\n。]{0,80}确认|确认[^\n。]{0,80}(?:Host|宿主)/u.test(block) ||
        !/(?:不得|禁止|不要)[^\n。]{0,40}(?:自动)?重试/u.test(block) ||
        !/(?:未知|不确定)[^\n。]{0,60}(?:人工核查|禁止再次|停止)/u.test(block);
    });
    if (incompleteWriteTool !== undefined) {
      return {
        passed: false,
        reason: PageContextReason.SideEffectIncomplete,
        context,
        subjectIndex: toolNames.indexOf(incompleteWriteTool),
      };
    }
  } else {
    const boundary = [
      findSection(sections, ["页面定位"]),
      findSection(sections, ["Agent 使用边界", "Agent 边界"]),
      findSection(sections, ["不属于本页面的能力", "不属于页面"]),
    ].filter((content): content is string => content !== undefined).join("\n");
    const positiveWriteClaims = context.body.replace(
      /(?:不|不得|禁止|不会|不能|不允许)[^\n。]{0,40}(?:创建|修改|更新|删除|写入)/gu,
      "",
    );
    if (!/只读/u.test(boundary) ||
      !/(?:不|不得|禁止|不会)[^\n。]{0,40}(?:创建|修改|更新|删除|写入)/u.test(boundary) ||
      /(?:可以|能够|允许|将会|会|直接|自动)[^\n。]{0,30}(?:创建|修改|更新|删除|写入)/u.test(positiveWriteClaims)) {
      return { passed: false, reason: PageContextReason.SideEffectIncomplete, context };
    }
  }
  return { passed: true, reason: PageContextReason.Passed, context };
}
