import type { SelectOption } from "./contracts.js";

export const scenarioOptions: SelectOption[] = [
  { label: "常规采购", value: "routine" },
  { label: "紧急采购", value: "urgent" },
  { label: "创新项目采购", value: "innovation" }
];

export const serviceProvinceOptions: SelectOption[] = [
  { label: "上海", value: "shanghai" },
  { label: "江苏", value: "jiangsu" },
  { label: "广东", value: "guangdong" },
  { label: "浙江", value: "zhejiang" }
];
