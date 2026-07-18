import { randomUUID } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  AnonymousEvaluationEnvelopeSchema,
  PublicValidationReportSchema,
  CodexScoreSchema,
  type AnonymousEvaluationEnvelope,
  type CodexScore,
  type PublicValidationReport,
} from "../../contracts/src/report-contracts.js";
import { EvaluationBoundaryError } from "./errors.js";

const FORBIDDEN_REPORT_SHAPES = [
  /https?:\/\//i,
  /(?:^|["'])\/(?:Users|home|private|tmp|var)\//i,
  /[A-Za-z]:\\/,
  /function-core|mcp-tool|SKILL\.md|operation\.json/i,
  /\b(?:function|class|import|export)\s+[A-Za-z_$]/,
  /=>|```/,
  /supplier|vendor|procurement|purchase|供应商|采购|预算|订单|业务/i,
];

export function buildPublicReport(options: {
  envelope: AnonymousEvaluationEnvelope;
  score: CodexScore;
  evaluatorStatus: "COMPLETE" | "EVALUATOR_UNAVAILABLE";
  now?: Date;
  runId?: string;
}): PublicValidationReport {
  const envelope = AnonymousEvaluationEnvelopeSchema.parse(options.envelope);
  if (
    (options.evaluatorStatus === "COMPLETE" &&
      options.score.issue_codes.includes("EVALUATOR_UNAVAILABLE")) ||
    (options.evaluatorStatus === "EVALUATOR_UNAVAILABLE" &&
      (options.score.verdict !== "BLOCKED" ||
        options.score.total_score !== 0 ||
        !options.score.issue_codes.includes("EVALUATOR_UNAVAILABLE")))
  ) {
    throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  return PublicValidationReportSchema.parse({
    schema_version: "v1",
    run_id: options.runId ?? randomUUID(),
    case_alias: envelope.case_alias,
    generated_at: (options.now ?? new Date()).toISOString(),
    evaluator_status: options.evaluatorStatus,
    verdict: options.score.verdict,
    total_score: options.score.total_score,
    dimensions: options.score.dimensions,
    metrics: envelope.metrics.map(({ weight: _weight, ...metric }) => metric),
    gates: envelope.gates,
    findings: envelope.findings,
    issue_codes: options.score.issue_codes,
  });
}

export function serializeAndScanPublicReport(
  reportInput: PublicValidationReport,
  forbiddenNeedles: readonly string[] = [],
): string {
  const report = PublicValidationReportSchema.parse(reportInput);
  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  const shapeScanText = serialized.replaceAll('"BUSINESS_VALIDATION"', '""');
  if (FORBIDDEN_REPORT_SHAPES.some((pattern) => pattern.test(shapeScanText))) {
    throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  for (const needle of forbiddenNeedles) {
    if (needle.length > 0 && serialized.includes(needle)) throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  return serialized;
}

function scanRenderedPublicReport(serialized: string, forbiddenNeedles: readonly string[]): void {
  const shapeScanText = serialized.replaceAll("BUSINESS_VALIDATION", "");
  if (FORBIDDEN_REPORT_SHAPES.some((pattern) => pattern.test(shapeScanText))) {
    throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
  for (const needle of forbiddenNeedles) {
    if (needle.length > 0 && serialized.includes(needle)) throw new EvaluationBoundaryError("REPORT_BLOCKED");
  }
}

export function renderPublicReportZhCn(reportInput: PublicValidationReport): string {
  const report = PublicValidationReportSchema.parse(reportInput);
  const passedMetrics = report.metrics.filter((metric) => metric.passed).length;
  const passedGates = report.gates.filter((gate) => gate.passed).length;
  const lines = [
    "# 匿名验证报告",
    "",
    `- Schema：${report.schema_version}`,
    `- Run：${report.run_id}`,
    `- Case：${report.case_alias}`,
    `- 生成时间：${report.generated_at}`,
    `- 评估器：${report.evaluator_status}`,
    `- 结论：${report.verdict}`,
    `- 总分：${report.total_score}`,
    `- 指标：${passedMetrics}/${report.metrics.length} 通过`,
    `- 门禁：${passedGates}/${report.gates.length} 通过`,
    `- 失败坐标：${report.findings.length}`,
    "",
    "## 维度分",
    "",
    "| 维度 | 分数 |",
    "| --- | ---: |",
    ...Object.entries(report.dimensions).map(([dimension, score]) => `| ${dimension} | ${score} |`),
    "",
    "## 指标明细",
    "",
    "| 指标 | 检查 | 类别 | 通过 | 得分 | 观测 |",
    "| --- | --- | --- | --- | ---: | --- |",
    ...report.metrics.map((metric) =>
      `| ${metric.id} | ${metric.check} | ${metric.category} | ${metric.passed ? "是" : "否"} | ${metric.score} | ${metric.observation} |`,
    ),
    "",
    "## 门禁",
    "",
    "| 门禁 | 通过 |",
    "| --- | --- |",
    ...report.gates.map((gate) => `| ${gate.id} | ${gate.passed ? "是" : "否"} |`),
    "",
    "## 失败坐标",
    "",
  ];
  if (report.findings.length === 0) {
    lines.push("无。", "");
  } else {
    lines.push(
      "| 指标 | 产物 | 检查 | 原因 | 对象序号 | 行为 |",
      "| --- | --- | --- | --- | ---: | --- |",
      ...report.findings.map((finding) =>
        `| ${finding.metric_id} | ${finding.artifact} | ${finding.check} | ${finding.reason} | ${finding.subject_index ?? "-"} | ${finding.behavior ?? "-"} |`,
      ),
      "",
    );
  }
  lines.push(
    "## Issue codes",
    "",
    report.issue_codes.length === 0 ? "无。" : report.issue_codes.map((code) => `- ${code}`).join("\n"),
    "",
    "## 隐私边界",
    "",
    "本报告只包含闭集枚举、布尔值、数值、匿名序号和随机标识；不包含候选内容、私有基准内容、页面文案、参数值、路径、调用正文、错误堆栈或修复文本。",
    "",
  );
  return lines.join("\n");
}

export async function writePublicReport(
  outputDirectory: string,
  report: PublicValidationReport,
  forbiddenNeedles: readonly string[] = [],
): Promise<void> {
  const serialized = serializeAndScanPublicReport(report, forbiddenNeedles);
  const rendered = renderPublicReportZhCn(report);
  scanRenderedPublicReport(rendered, forbiddenNeedles);
  await mkdir(outputDirectory, { recursive: true });
  const temporary = path.join(outputDirectory, `.report-${randomUUID()}.tmp`);
  const renderedTemporary = path.join(outputDirectory, `.report-zh-${randomUUID()}.tmp`);
  const destination = path.join(outputDirectory, "report.json");
  const renderedDestination = path.join(outputDirectory, "report.zh-CN.md");
  await Promise.all([
    writeFile(temporary, serialized, { encoding: "utf8", mode: 0o600, flag: "wx" }),
    writeFile(renderedTemporary, rendered, { encoding: "utf8", mode: 0o600, flag: "wx" }),
  ]);
  await Promise.all([
    rename(temporary, destination),
    rename(renderedTemporary, renderedDestination),
  ]);
}

export const unavailableScore: CodexScore = CodexScoreSchema.parse({
  schema_version: "v1",
  verdict: "BLOCKED",
  total_score: 0,
  dimensions: Object.freeze({
    structural_accuracy: 0,
    behavioral_fidelity: 0,
    source_modeling: 0,
    integration_quality: 0,
    safety_and_evidence: 0,
  }),
  issue_codes: ["EVALUATOR_UNAVAILABLE"],
});
