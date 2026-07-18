import type {
  DepartmentOptionsQuery,
  PurchaseTypeOptionsQuery
} from "../../../packages/contracts/src/index.js";

const purchaseTypes = {
  goods: { label: "货物采购", value: "goods" },
  services: { label: "服务采购", value: "services" },
  framework: { label: "框架协议采购", value: "framework" }
} as const;

const purchaseTypeValuesByScenario = {
  routine: ["goods", "services", "framework"],
  urgent: ["goods", "services"],
  innovation: ["services", "framework"]
} as const;

const departmentOptionsByCombination: Record<string, readonly { label: string; value: string }[]> = {
  "routine:goods": [
    { label: "生产运营中心", value: "DPT-101" },
    { label: "采购运营中心", value: "DPT-102" }
  ],
  "routine:services": [
    { label: "采购运营中心", value: "DPT-102" },
    { label: "共享服务中心", value: "DPT-201" }
  ],
  "routine:framework": [
    { label: "采购运营中心", value: "DPT-102" },
    { label: "财务管控中心", value: "DPT-301" }
  ],
  "urgent:goods": [
    { label: "应急采购组", value: "DPT-901" },
    { label: "生产运营中心", value: "DPT-101" }
  ],
  "urgent:services": [
    { label: "应急采购组", value: "DPT-901" },
    { label: "共享服务中心", value: "DPT-201" }
  ],
  "innovation:services": [
    { label: "创新项目中心", value: "DPT-701" },
    { label: "共享服务中心", value: "DPT-201" }
  ],
  "innovation:framework": [
    { label: "创新项目中心", value: "DPT-701" },
    { label: "财务管控中心", value: "DPT-301" }
  ]
};

export function getPurchaseTypeOptions(scenario: PurchaseTypeOptionsQuery["scenario"]) {
  return purchaseTypeValuesByScenario[scenario].map((value) => ({ ...purchaseTypes[value] }));
}

export function getPurchaseTypeOptionSetId(scenario: PurchaseTypeOptionsQuery["scenario"]) {
  return `ptset_${scenario}_202607` as const;
}

export function getDepartmentOptions(query: DepartmentOptionsQuery) {
  return (departmentOptionsByCombination[`${query.scenario}:${query.purchaseType}`] ?? [])
    .map((option) => ({ ...option }));
}

export function getDepartmentOptionSetId(query: Pick<DepartmentOptionsQuery, "scenario" | "purchaseType">) {
  return `deptset_${query.scenario}_${query.purchaseType}_202607` as const;
}

export function isPurchaseTypeAllowed(query: DepartmentOptionsQuery): boolean {
  return purchaseTypeValuesByScenario[query.scenario].some((value) => value === query.purchaseType)
    && query.purchaseTypeOptionSetId === getPurchaseTypeOptionSetId(query.scenario);
}

export function isDepartmentAllowed(query: DepartmentOptionsQuery, departmentCode: string): boolean {
  return getDepartmentOptions(query).some((option) => option.value === departmentCode);
}

export function getPolicyRequestId(query: {
  view: "table" | "form";
  scenario: DepartmentOptionsQuery["scenario"];
  purchaseType: DepartmentOptionsQuery["purchaseType"];
  departmentCode?: string | undefined;
}) {
  return `pol_${query.view}_${query.scenario}_${query.purchaseType}_${query.departmentCode ?? "catalog"}_202607` as const;
}
