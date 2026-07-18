import type { BusinessControlMetadata } from "./contracts.js";

export const baseApplicationControls: BusinessControlMetadata[] = [
  { fieldKey: "suggestedSupplier", family: "AutoComplete", label: "建议供应商", required: true, placeholder: "输入供应商名称或简称", options: [{ label: "华辰精密制造", value: "华辰精密制造" }, { label: "远景工业服务", value: "远景工业服务" }, { label: "海岳数字科技", value: "海岳数字科技" }] },
  { fieldKey: "categoryPath", family: "Cascader", label: "采购分类", required: true, placeholder: "选择采购分类", options: [{ label: "生产物料", value: "material" }, { label: "机械加工件", value: "machining", parentValue: "material" }, { label: "电子元器件", value: "electronic", parentValue: "material" }, { label: "企业服务", value: "service" }, { label: "技术服务", value: "technical", parentValue: "service" }, { label: "物流服务", value: "logistics", parentValue: "service" }] },
  { fieldKey: "complianceRequirements", family: "Checkbox", label: "合规要求", required: true, options: [{ label: "质量体系认证", value: "quality" }, { label: "环境体系认证", value: "environment" }, { label: "信息安全认证", value: "security" }] },
  { fieldKey: "priorityColor", family: "ColorPicker", label: "项目标识色", required: true, presets: [{ label: "标准蓝", value: "#1677ff" }, { label: "关注橙", value: "#fa8c16" }, { label: "紧急红", value: "#f5222d" }], defaultValue: "#1677ff" },
  { fieldKey: "neededDate", family: "DatePicker", label: "期望交付日期", required: true, placeholder: "选择期望交付日期", format: "YYYY-MM-DD", presets: [{ label: "本周五", value: "2026-07-17" }, { label: "本月底", value: "2026-07-31" }] },
  { fieldKey: "requestTitle", family: "Input", label: "采购项目名称", required: true, placeholder: "例如：第三季度生产线备件采购", max: 120 },
  { fieldKey: "estimatedAmount", family: "InputNumber", label: "预计采购金额", required: true, min: 1, max: 100000000, step: 1000 },
  { fieldKey: "stakeholderMentions", family: "Mentions", label: "协同团队", required: true, placeholder: "输入 @ 提及协同团队", options: [{ label: "采购运营组", value: "采购运营组" }, { label: "质量管理组", value: "质量管理组" }, { label: "信息安全组", value: "信息安全组" }] },
  { fieldKey: "procurementMode", family: "Radio", label: "采购方式", required: true, options: [{ label: "询比价", value: "inquiry" }, { label: "竞争性谈判", value: "negotiation" }, { label: "单一来源", value: "single-source" }] },
  { fieldKey: "importanceRating", family: "Rate", label: "项目重要程度", required: true, min: 0, max: 5, step: 0.5 },
  { fieldKey: "costCenter", family: "Select", label: "成本中心", required: true, placeholder: "选择成本中心", options: [{ label: "生产运营中心", value: "CC-110" }, { label: "产品研发中心", value: "CC-220" }, { label: "企业服务中心", value: "CC-330" }] },
  { fieldKey: "budgetRange", family: "Slider", label: "预算执行区间", required: true, min: 0, max: 100, step: 10, marks: [{ value: 0, label: "0%" }, { value: 50, label: "50%" }, { value: 100, label: "100%" }], defaultValue: [20, 80] },
  { fieldKey: "urgentDelivery", family: "Switch", label: "是否要求加急交付", required: true, options: [{ label: "加急", value: "true" }, { label: "常规", value: "false" }], defaultValue: false },
  { fieldKey: "deliveryTime", family: "TimePicker", label: "每日收货截止时间", required: true, placeholder: "选择收货时间", format: "HH:mm", step: 15, presets: [{ label: "上午收货", value: "10:00" }, { label: "下午收货", value: "16:00" }] },
  { fieldKey: "evaluationMembers", family: "Transfer", label: "采购评审成员", required: true, options: [{ label: "采购负责人", value: "buyer-lead" }, { label: "质量工程师", value: "quality-engineer" }, { label: "财务经理", value: "finance-manager" }, { label: "需求部门负责人", value: "owner-lead" }] },
  { fieldKey: "ownerDepartment", family: "TreeSelect", label: "需求部门", required: true, placeholder: "选择需求部门", options: [{ label: "制造中心", value: "DPT-100" }, { label: "结构件事业部", value: "DPT-101", parentValue: "DPT-100" }, { label: "电子事业部", value: "DPT-102", parentValue: "DPT-100" }, { label: "职能中心", value: "DPT-200" }, { label: "信息技术部", value: "DPT-201", parentValue: "DPT-200" }] },
  { fieldKey: "attachments", family: "Upload", label: "采购需求附件", required: false, accept: ["application/pdf", "image/png", "text/plain"], maxFiles: 3, maxBytes: 262144 },
  { fieldKey: "justification", family: "Textarea", label: "采购背景与准入说明", required: true, placeholder: "说明采购背景、交付范围、供应商准入原因和验收要求", max: 1000 }
];

export function createBusinessValues(controls: BusinessControlMetadata[]): Record<string, any> {
  return Object.fromEntries(controls.map((control) => {
    if (control.defaultValue !== undefined) return [control.fieldKey, control.defaultValue];
    if (["Checkbox", "Transfer", "Upload"].includes(control.family)) return [control.fieldKey, []];
    if (control.family === "Switch") return [control.fieldKey, false];
    if (control.family === "Slider") return [control.fieldKey, [control.min ?? 0, control.max ?? 100]];
    if (control.family === "ColorPicker") return [control.fieldKey, control.presets?.[0]?.value ?? "#1677ff"];
    if (control.family === "Rate") return [control.fieldKey, 3];
    return [control.fieldKey, undefined];
  }));
}
