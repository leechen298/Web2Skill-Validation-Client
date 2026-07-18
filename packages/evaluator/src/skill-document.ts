import type { Capability, CapabilityBundle } from "./private-baseline.js";

export type SkillDocumentReason =
  | "MATCHED"
  | "SKILL_FRONTMATTER_INVALID"
  | "SKILL_CONTENT_INCOMPLETE"
  | "SKILL_SECTION_MISSING"
  | "SKILL_TOOL_SET_MISMATCH"
  | "SKILL_TOOL_GUIDANCE_INCOMPLETE"
  | "SKILL_CAPABILITY_ROUTING_MISMATCH"
  | "SKILL_HANDOFF_MISMATCH"
  | "SKILL_FREE_COMBINATION_MISSING"
  | "SKILL_OUTPUT_MISMATCH"
  | "SKILL_FAILURE_HANDLING_MISSING"
  | "SKILL_DRY_RUN_MISSING"
  | "SKILL_SIDE_EFFECT_MISMATCH"
  | "SKILL_CONFIRMATION_MISSING"
  | "SKILL_NO_RETRY_MISSING"
  | "SKILL_EXAMPLES_INCOMPLETE";

export type SkillDocumentDiagnostic = Readonly<{
  passed: boolean;
  reason: SkillDocumentReason;
  subjectIndex?: number;
}>;

const passed = (): SkillDocumentDiagnostic => ({ passed: true, reason: "MATCHED" });
const failed = (reason: Exclude<SkillDocumentReason, "MATCHED">, subjectIndex?: number): SkillDocumentDiagnostic => ({
  passed: false,
  reason,
  ...(subjectIndex === undefined ? {} : { subjectIndex }),
});

function chineseCount(value: string): number {
  return value.match(/[\u3400-\u9fff]/gu)?.length ?? 0;
}

function escaped(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function section(markdown: string, headings: readonly string[]): string | undefined {
  const alternatives = headings.map(escaped).join("|");
  const match = new RegExp(`^##\\s+(?:\\d+(?:\\.\\d+)?[.、]?\\s*)?(?:${alternatives})\\s*$`, "imu").exec(markdown);
  if (match === null) return undefined;
  const start = match.index + match[0].length;
  const next = /^##\s+/mu.exec(markdown.slice(start));
  return markdown.slice(start, next === null ? undefined : start + next.index);
}

function toolGuidance(markdown: string, toolName: string): string | undefined {
  const heading = new RegExp("^###\\s+[^\\n]*`" + escaped(toolName) + "`[^\\n]*$", "mu").exec(markdown);
  if (heading === null) return undefined;
  const start = heading.index + heading[0].length;
  const next = /^#{2,3}\s+/mu.exec(markdown.slice(start));
  return markdown.slice(start, next === null ? undefined : start + next.index);
}

function guidanceCoversCapability(block: string, capability: Capability): boolean {
  if (chineseCount(block) < 70) return false;
  if (!/(?:适用|调用时机|当用户|需要|用于)/u.test(block)) return false;
  if (!/(?:输入|入参|无入参|空对象)/u.test(block)) return false;
  if (!/(?:输出|返回)/u.test(block)) return false;
  if (!/(?:交接|下游|传给|直接回答|独立结束|结束任务)/u.test(block)) return false;
  if (!/(?:跳过|不要|不得|无需|不应|停止|不适用)/u.test(block)) return false;
  if (capability.sideEffect === "read" && !block.includes("只读")) return false;
  if (capability.sideEffect !== "read" && !new RegExp(capability.sideEffect === "create" ? "创建|上传|写入" : capability.sideEffect === "update" ? "更新|写入" : "删除", "u").test(block)) return false;
  if (capability.inputs.length === 0 && !/(?:无入参|空对象|`\{\}`)/u.test(block)) return false;
  for (const input of capability.inputs) {
    if (!block.includes(`\`${input.name}\``)) return false;
    if (input.required && !/(?:必填|必须|唯一入参|要求)/u.test(block)) return false;
    if (!input.required && !/(?:可选|条件|需要时|仅当)/u.test(block)) return false;
  }
  return capability.successRule.requiredOutputPaths.every((path) => {
    const leaf = path.at(-1);
    return leaf !== undefined && block.includes(`\`${leaf}\``);
  });
}

function noAutomaticRetry(markdown: string): boolean {
  return /(?:do not|don't|never|must not)[^\n.]{0,80}(?:automatically\s+)?retry/iu.test(markdown) ||
    /(?:不得|禁止|不要)[^\n。]{0,40}(?:自动)?重试/u.test(markdown);
}

function guidanceSkill(markdown: string): boolean {
  const freelyComposable = /(?:按需|自由|自行|灵活).{0,40}(?:选择|组合|调用|使用)|(?:选择|组合|调用|使用).{0,40}(?:按需|自由|自行|灵活)/su.test(markdown);
  const explicitlyPartial = /(?:无需|不必|不需要|不要求|不得|禁止).{0,60}(?:每次|始终|一律)?.{0,30}(?:完整|全部|所有).{0,24}(?:链路|调用链|流程|工具|能力)/su.test(markdown);
  const forcesCompleteChain = /(?:每次|始终|一律).{0,24}(?:必须|需要|应当).{0,40}(?:完整|全部|所有)|(?:必须|务必).{0,24}(?:依次|顺序).{0,30}(?:全部|所有)/su.test(markdown);
  return freelyComposable && explicitlyPartial && !forcesCompleteChain;
}

function sourcePathNotation(path: readonly string[]): string {
  return path.reduce((result, segment) => segment === "*" ? `${result}[]` : result.length === 0 ? segment : `${result}.${segment}`, "");
}

export function skillDocumentDiagnostic(markdown: string | undefined, bundle: CapabilityBundle): SkillDocumentDiagnostic {
  if (markdown === undefined) return failed("SKILL_CONTENT_INCOMPLETE");
  const frontmatter = /^---\r?\nname:\s*["']?([a-z][a-z0-9-]*)["']?\r?\ndescription:\s*["']?([^\r\n"']+)["']?\r?\n---\r?\n/su.exec(markdown);
  if (frontmatter === null || chineseCount(frontmatter[2] ?? "") < 28 || !/^#\s+[^\n]*[\u3400-\u9fff]/mu.test(markdown)) {
    return failed("SKILL_FRONTMATTER_INVALID");
  }
  if (markdown.length < 4_000 || chineseCount(markdown) < 1_500) return failed("SKILL_CONTENT_INCOMPLETE");

  const requiredSections = {
    scope: section(markdown, ["定位与适用范围", "目标、适用范围与边界", "Skill 目标与适用范围"]),
    tools: section(markdown, ["能力目录", "Tool 选择总览", "工具目录"]),
    inputs: section(markdown, ["输入与来源", "输入收集与校验"]),
    handoffs: section(markdown, ["状态与交接", "Handoff 与来源有效期", "交接与状态失效"]),
    routes: section(markdown, ["意图路由", "意图路由和最小调用集合"]),
    recipes: section(markdown, ["推荐组合", "推荐组合配方"]),
    freedom: section(markdown, ["自由组合边界", "自由组合规则与停止条件"]),
    output: section(markdown, ["输出组织", "用户输出规范", "输出"]),
    failures: section(markdown, ["失败分类与恢复", "失败处理"]),
    safety: section(markdown, ["安全与副作用", "安全、隐私和 dry-run", "安全"]),
    examples: section(markdown, ["完整调用示例", "示例"]),
    checklist: section(markdown, ["Agent 自检清单", "自检清单"]),
  } as const;
  if (Object.values(requiredSections).some((value) => value === undefined || chineseCount(value) < 45)) {
    return failed("SKILL_SECTION_MISSING");
  }

  for (let index = 0; index < bundle.capabilities.length; index += 1) {
    const capability = bundle.capabilities[index]!;
    const block = toolGuidance(requiredSections.tools!, capability.toolName);
    if (block === undefined) return failed("SKILL_TOOL_SET_MISMATCH", index);
    if (!guidanceCoversCapability(block, capability)) return failed("SKILL_TOOL_GUIDANCE_INCOMPLETE", index);
  }

  const inputs = requiredSections.inputs!;
  if (bundle.capabilities.some((capability) => capability.inputs.some((input) => !inputs.includes(`\`${input.name}\``)))) {
    return failed("SKILL_CAPABILITY_ROUTING_MISMATCH");
  }

  const handoffs = requiredSections.handoffs!;
  for (let handoffIndex = 0; handoffIndex < bundle.handoffs.length; handoffIndex += 1) {
    const handoff = bundle.handoffs[handoffIndex]!;
    for (const mapping of handoff.mappings) {
      const notation = sourcePathNotation(mapping.sourcePath);
      const line = handoffs.split(/\r?\n/u).find((candidate) =>
        candidate.includes(`\`${notation}\``) && candidate.includes(`\`${mapping.targetInput}\``),
      );
      if (line === undefined) return failed("SKILL_HANDOFF_MISMATCH", handoffIndex);
    }
  }
  if (!/(?:失效|作废|清空|重新获取)/u.test(handoffs)) return failed("SKILL_HANDOFF_MISMATCH");

  if (!guidanceSkill(`${requiredSections.recipes}\n${requiredSections.freedom}`)) {
    return failed("SKILL_FREE_COMBINATION_MISSING");
  }
  if (!/(?:信息不足|缺少|歧义|多个候选)/u.test(`${requiredSections.routes}\n${requiredSections.freedom}`) ||
    !/(?:停止|结束)/u.test(`${requiredSections.routes}\n${requiredSections.freedom}`)) {
    return failed("SKILL_FREE_COMBINATION_MISSING");
  }

  const output = requiredSections.output!;
  if (bundle.capabilities.some((capability) => capability.successRule.requiredOutputPaths.some((path) => {
    const leaf = path.at(-1);
    return leaf === undefined || !output.includes(`\`${leaf}\``);
  }))) return failed("SKILL_OUTPUT_MISMATCH");

  const failures = requiredSections.failures!;
  const failureTopics = [
    /参数|inputSchema/u,
    /来源|同源|token|ID/u,
    /HTTP|网络|超时|断连/u,
    /响应|出参|结构/u,
    /空结果|不存在|404/u,
    /重试/u,
  ];
  if (failureTopics.some((topic) => !topic.test(failures))) return failed("SKILL_FAILURE_HANDLING_MISSING");

  const safety = `${requiredSections.safety}\n${requiredSections.failures}`;
  if (!/(?:dry-run|dry run|试运行)/iu.test(safety)) return failed("SKILL_DRY_RUN_MISSING");
  const writeCapabilities = bundle.capabilities.filter((capability) => capability.sideEffect !== "read");
  if (writeCapabilities.length === 0) {
    if (!requiredSections.safety!.includes("只读")) return failed("SKILL_SIDE_EFFECT_MISMATCH");
  } else {
    if (!/(?:创建|上传|更新|删除|写入)/u.test(safety)) return failed("SKILL_SIDE_EFFECT_MISMATCH");
    if (!/(?:Host|宿主)[^\n。]{0,80}确认|确认[^\n。]{0,80}(?:Host|宿主)/u.test(safety)) return failed("SKILL_CONFIRMATION_MISSING");
    if (!noAutomaticRetry(safety)) return failed("SKILL_NO_RETRY_MISSING");
    if (!/(?:未知|不确定)[^\n。]{0,60}(?:停止|人工核查|禁止再次)/u.test(safety)) {
      return failed("SKILL_SIDE_EFFECT_MISMATCH");
    }
  }

  const examples = requiredSections.examples!;
  const exampleCount = examples.match(/^###\s+示例/gmu)?.length ?? 0;
  const referencedTools = bundle.capabilities.filter((capability) => examples.includes(`\`${capability.toolName}\``)).length;
  if (exampleCount < 3 || referencedTools < Math.min(3, bundle.capabilities.length) ||
    !/(?:用户目标|用户请求)/u.test(examples) || !/(?:调用|步骤)/u.test(examples) ||
    !/(?:停止条件|结束条件)/u.test(examples) || !/(?:回答|输出)/u.test(examples)) {
    return failed("SKILL_EXAMPLES_INCOMPLETE");
  }
  return passed();
}

export function skillDocumentContract(markdown: string | undefined, bundle: CapabilityBundle): boolean {
  return skillDocumentDiagnostic(markdown, bundle).passed;
}
