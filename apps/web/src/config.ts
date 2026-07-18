import type { SelectOption } from "./contracts.js";

export const purchaseTypes: SelectOption[] = [
  { label: "货物采购", value: "goods" },
  { label: "服务采购", value: "services" },
  { label: "框架协议采购", value: "framework" }
];

export const scenarioOptions: SelectOption[] = [
  { label: "常规采购", value: "routine" },
  { label: "紧急采购", value: "urgent" },
  { label: "创新项目采购", value: "innovation" }
];

const purchaseTypeValuesByScenario: Record<string, readonly string[]> = {
  routine: ["goods", "services", "framework"],
  urgent: ["goods", "services"],
  innovation: ["services", "framework"]
};

export function purchaseTypesForScenario(scenario?: string): SelectOption[] {
  if (!scenario) return [];
  const allowed = purchaseTypeValuesByScenario[scenario] ?? [];
  return purchaseTypes.filter((option) => allowed.includes(option.value));
}

export const serviceProvinceOptions: SelectOption[] = [
  { label: "上海", value: "shanghai" },
  { label: "江苏", value: "jiangsu" },
  { label: "广东", value: "guangdong" },
  { label: "浙江", value: "zhejiang" }
];
