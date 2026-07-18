import { readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { mcpDocumentationDiagnostic } from "../../packages/evaluator/src/mcp-documentation.js";
import { pageContextDiagnostic } from "../../packages/evaluator/src/page-context.js";
import { loadPrivateBaseline } from "../../packages/evaluator/src/private-baseline.js";
import { skillDocumentDiagnostic } from "../../packages/evaluator/src/skill-document.js";

const privateRoot = path.join(process.cwd(), "validation/private");

describe("detailed Chinese documentation contracts", () => {
  test.each([
    ["enterprise-supplier-catalog-search", 8],
    ["enterprise-procurement-request-create", 9],
  ] as const)("accepts the complete %s Page/MCP/Skill reference", async (caseName, toolCount) => {
    const baseline = await loadPrivateBaseline(privateRoot, caseName);
    expect(baseline.bundle.capabilities).toHaveLength(toolCount);
    expect(mcpDocumentationDiagnostic(baseline.mcpDocumentation, baseline.bundle)).toEqual({
      passed: true,
      reason: "MCP_DOCUMENTATION_PASSED",
    });
    expect(skillDocumentDiagnostic(baseline.skill, baseline.bundle)).toEqual({ passed: true, reason: "MATCHED" });
    expect(pageContextDiagnostic(
      baseline.pageDocumentation,
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
      baseline.bundle.capabilities
        .filter((capability) => capability.sideEffect !== "read")
        .map((capability) => capability.toolName),
    ).passed).toBe(true);
  });

  test("rejects a brief, missing-Tool, incomplete-call, or example-free MCP manual", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    const firstTool = baseline.bundle.capabilities[0]!.toolName;
    const fourthInput = baseline.bundle.capabilities[3]!.inputs[0]!.name;
    expect(mcpDocumentationDiagnostic("# 简略说明", baseline.bundle).reason).toBe(
      "MCP_DOCUMENTATION_CONTENT_INCOMPLETE",
    );
    expect(mcpDocumentationDiagnostic(
      baseline.mcpDocumentation.replace(`## 5. T01 \`${firstTool}\``, "## 5. T01 `anonymous_tool`"),
      baseline.bundle,
    )).toMatchObject({
      passed: false,
      reason: "MCP_DOCUMENTATION_TOOL_COVERAGE_INCOMPLETE",
      subjectIndex: 0,
    });
    const fourthHeading = `## 8. T04 \`${baseline.bundle.capabilities[3]!.toolName}\``;
    const fourthStart = baseline.mcpDocumentation.indexOf(fourthHeading);
    const fourthEnd = baseline.mcpDocumentation.indexOf("\n## ", fourthStart + fourthHeading.length);
    const incompleteCall = `${baseline.mcpDocumentation.slice(0, fourthStart)}${baseline.mcpDocumentation
      .slice(fourthStart, fourthEnd)
      .replaceAll(`\`${fourthInput}\``, "`anonymous_input`")}${baseline.mcpDocumentation.slice(fourthEnd)}`;
    expect(mcpDocumentationDiagnostic(incompleteCall, baseline.bundle)).toMatchObject({
      passed: false,
      reason: "MCP_DOCUMENTATION_CALL_CONTRACT_INCOMPLETE",
      subjectIndex: 3,
    });
    expect(mcpDocumentationDiagnostic(
      baseline.mcpDocumentation.replaceAll('"isError": true', '"isError": false').replaceAll("isError=true", "isError=false"),
      baseline.bundle,
    ).reason).toBe("MCP_DOCUMENTATION_EXAMPLES_INCOMPLETE");
  });

  test("rejects a brief Skill, wrong per-Tool input ownership, missing handoff, or missing examples", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    expect(skillDocumentDiagnostic("---\nname: short\ndescription: 简略\n---\n# 简略", baseline.bundle).reason).toBe(
      "SKILL_FRONTMATTER_INVALID",
    );
    const capability = baseline.bundle.capabilities[3]!;
    const heading = `### T04 \`${capability.toolName}\``;
    const start = baseline.skill.indexOf(heading);
    const end = baseline.skill.indexOf("\n### ", start + heading.length);
    const wrongInputOwnership = `${baseline.skill.slice(0, start)}${baseline.skill
      .slice(start, end)
      .replaceAll(`\`${capability.inputs[0]!.name}\``, "`anonymous_input`")}${baseline.skill.slice(end)}`;
    expect(skillDocumentDiagnostic(wrongInputOwnership, baseline.bundle)).toMatchObject({
      passed: false,
      reason: "SKILL_TOOL_GUIDANCE_INCOMPLETE",
      subjectIndex: 3,
    });
    const missingHandoff = baseline.skill.replace(
      /^\| T04 `optionSetId` \| T05\/T07 `purchaseTypeOptionSetId` \|[^\n]*\n/mu,
      "",
    );
    expect(skillDocumentDiagnostic(missingHandoff, baseline.bundle).reason).toBe("SKILL_HANDOFF_MISMATCH");
    expect(skillDocumentDiagnostic(baseline.skill.replaceAll("### 示例", "### 场景"), baseline.bundle).reason).toBe(
      "SKILL_EXAMPLES_INCOMPLETE",
    );
  });

  test("requires an explicit write-side-effect section in a write-capable PAGE.md", async () => {
    const caseRoot = path.join(privateRoot, "enterprise-procurement-request-create");
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-procurement-request-create");
    const page = await readFile(path.join(caseRoot, "PAGE.md"), "utf8");
    expect(pageContextDiagnostic(
      page.replace("## 副作用与确认", "## 其他说明"),
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
      baseline.bundle.capabilities
        .filter((capability) => capability.sideEffect !== "read")
        .map((capability) => capability.toolName),
    ).reason).toBe("PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE");
  });

  test("requires every write Tool to be named in the PAGE side-effect section", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-procurement-request-create");
    const writeTools = baseline.bundle.capabilities
      .filter((capability) => capability.sideEffect !== "read")
      .map((capability) => capability.toolName);
    expect(writeTools).toHaveLength(2);
    const sectionStart = baseline.pageDocumentation.indexOf("## 副作用与确认");
    const sectionEnd = baseline.pageDocumentation.indexOf("\n## ", sectionStart + 4);
    const section = baseline.pageDocumentation.slice(sectionStart, sectionEnd);
    const page = `${baseline.pageDocumentation.slice(0, sectionStart)}${section.replaceAll(
      `\`${writeTools[0]}\``,
      "`anonymous_write_tool`",
    )}${baseline.pageDocumentation.slice(sectionEnd)}`;
    expect(pageContextDiagnostic(
      page,
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
      writeTools,
    )).toMatchObject({
      passed: false,
      reason: "PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE",
      subjectIndex: baseline.bundle.capabilities.findIndex((capability) => capability.toolName === writeTools[0]),
    });
  });

  test("requires confirmation, no-retry, and unknown-result handling for each write Tool", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-procurement-request-create");
    const writeTools = baseline.bundle.capabilities
      .filter((capability) => capability.sideEffect !== "read")
      .map((capability) => capability.toolName);
    for (const writeTool of writeTools) {
      const sectionStart = baseline.pageDocumentation.indexOf("## 副作用与确认");
      const sectionEnd = baseline.pageDocumentation.indexOf("\n## ", sectionStart + 4);
      const section = baseline.pageDocumentation.slice(sectionStart, sectionEnd);
      const bulletStart = section.indexOf(`- \`${writeTool}\``);
      const nextBullet = section.indexOf("\n- ", bulletStart + 2);
      const bulletEnd = nextBullet < 0 ? section.length : nextBullet;
      const mutatedBullet = section.slice(bulletStart, bulletEnd).replaceAll("Host", "运行方");
      expect(mutatedBullet).not.toBe(section.slice(bulletStart, bulletEnd));
      const mutatedSection = `${section.slice(0, bulletStart)}${mutatedBullet}${section.slice(bulletEnd)}`;
      const page = `${baseline.pageDocumentation.slice(0, sectionStart)}${mutatedSection}${baseline.pageDocumentation.slice(sectionEnd)}`;
      expect(pageContextDiagnostic(
        page,
        baseline.bundle.capabilities.map((capability) => capability.toolName),
        baseline.pageContext.route,
        writeTools,
      )).toMatchObject({
        passed: false,
        reason: "PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE",
        subjectIndex: baseline.bundle.capabilities.findIndex((capability) => capability.toolName === writeTool),
      });
    }
  });

  test("requires a read-only PAGE to state its non-write boundary", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    const page = baseline.pageDocumentation.replaceAll("只读", "可写");
    expect(pageContextDiagnostic(
      page,
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
    ).reason).toBe("PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE");
    expect(pageContextDiagnostic(
      `${baseline.pageDocumentation}\n\nAgent 可以直接创建正式记录。\n`,
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
    ).reason).toBe("PAGE_CONTEXT_SIDE_EFFECT_INCOMPLETE");
    expect(pageContextDiagnostic(
      baseline.pageDocumentation.replace("不创建、修改、审批或删除", "不会创建、修改、审批或删除"),
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
    ).passed).toBe(true);
  });

  test("rejects an overlong PAGE body or frontmatter description", async () => {
    const baseline = await loadPrivateBaseline(privateRoot, "enterprise-supplier-catalog-search");
    expect(pageContextDiagnostic(
      `${baseline.pageDocumentation}\n${"页面背景补充。".repeat(1_000)}`,
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
    ).reason).toBe("PAGE_CONTEXT_CONTENT_INCOMPLETE");
    expect(pageContextDiagnostic(
      baseline.pageDocumentation.replace(
        /^description: .+$/mu,
        `description: ${"页面说明".repeat(80)}`,
      ),
      baseline.bundle.capabilities.map((capability) => capability.toolName),
      baseline.pageContext.route,
    ).reason).toBe("PAGE_CONTEXT_FRONTMATTER_INVALID");
  });
});
