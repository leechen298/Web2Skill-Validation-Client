import {
  controlFamilies,
  type ConditionalMetadataQuery,
  type ControlFamily,
  type ControlMetadata,
  type PageView
} from "../../../packages/contracts/src/index.js";

const commonOptions = {
  categories: [
    { label: "办公设备", value: "office-equipment" },
    { label: "专业服务", value: "professional-services" },
    { label: "生产物料", value: "production-material" }
  ],
  regions: [
    { label: "华东", value: "east" },
    { label: "上海", value: "shanghai", parentValue: "east" },
    { label: "江苏", value: "jiangsu", parentValue: "east" },
    { label: "华南", value: "south" },
    { label: "广东", value: "guangdong", parentValue: "south" }
  ],
  certifications: [
    { label: "质量管理", value: "quality" },
    { label: "环境管理", value: "environment" },
    { label: "信息安全", value: "security" }
  ],
  cooperationModes: [
    { label: "直接合作", value: "direct" },
    { label: "平台合作", value: "platform" },
    { label: "联合交付", value: "joint" }
  ],
  units: [
    { label: "集团采购中心", value: "group-procurement" },
    { label: "华东运营部", value: "east-operations", parentValue: "group-procurement" },
    { label: "华南运营部", value: "south-operations", parentValue: "group-procurement" }
  ],
  services: [
    { label: "安装", value: "installation" },
    { label: "培训", value: "training" },
    { label: "维保", value: "maintenance" }
  ]
} as const;

const scenarioNames: Record<ConditionalMetadataQuery["scenario"], string> = {
  routine: "常规采购",
  urgent: "紧急采购",
  innovation: "创新试点"
};

const purchaseTypeNames: Record<ConditionalMetadataQuery["purchaseType"], string> = {
  goods: "货物",
  services: "服务",
  framework: "框架协议"
};

const fieldKeys: Record<CatalogKind, Record<ControlFamily, string>> = {
  profile: {
    AutoComplete: "preferredPartner",
    Cascader: "operatingRegion",
    Checkbox: "requiredCertifications",
    ColorPicker: "identityColor",
    DatePicker: "agreementExpiry",
    Input: "organizationReference",
    InputNumber: "annualCapacity",
    Mentions: "relationshipManagers",
    Radio: "cooperationModel",
    Rate: "minimumQualityRating",
    Select: "primaryCategory",
    Slider: "leadTimeWindow",
    Switch: "supportsRush",
    TimePicker: "serviceStartTime",
    Transfer: "servicePortfolio",
    TreeSelect: "responsibleUnit",
    Upload: "qualificationFiles",
    Textarea: "organizationNotes"
  },
  policy: {
    AutoComplete: "policySupplier",
    Cascader: "eligibleRegion",
    Checkbox: "mandatoryCredentials",
    ColorPicker: "riskColor",
    DatePicker: "policyEffectiveDate",
    Input: "policyReference",
    InputNumber: "spendLimit",
    Mentions: "approvalParticipants",
    Radio: "sourcingRoute",
    Rate: "riskToleranceRating",
    Select: "policyCategory",
    Slider: "permittedLeadTime",
    Switch: "expediteApproved",
    TimePicker: "deliveryCutoff",
    Transfer: "requiredServices",
    TreeSelect: "approverUnit",
    Upload: "supportingDocuments",
    Textarea: "specialTerms"
  }
};

type CatalogKind = "profile" | "policy";

function createControl(
  family: ControlFamily,
  kind: CatalogKind,
  qualifier: string,
  conditional?: ConditionalMetadataQuery
): ControlMetadata {
  const fieldKey = fieldKeys[kind][family];
  const prefix = kind === "profile" ? "组织" : qualifier;
  const base = { fieldKey, family, required: family !== "Upload" } as const;

  switch (family) {
    case "AutoComplete":
      return {
        ...base,
        label: `${prefix}供应商建议`,
        placeholder: "输入名称或编号",
        options: [
          { label: `${prefix}优选供应商 A`, value: `${kind}-recommended-a` },
          { label: `${prefix}优选供应商 B`, value: `${kind}-recommended-b` }
        ]
      };
    case "Cascader":
      return { ...base, label: `${prefix}交付区域`, options: [...commonOptions.regions] };
    case "Checkbox":
      return { ...base, label: `${prefix}资质要求`, options: [...commonOptions.certifications] };
    case "ColorPicker":
      return { ...base, label: `${prefix}标识颜色`, format: "hex", defaultValue: kind === "profile" ? "#1677FF" : "#2F855A" };
    case "DatePicker":
      return {
        ...base,
        label: `${prefix}期望日期`,
        format: "YYYY-MM-DD",
        presets: [
          { label: "年初", value: "2026-01-01" },
          { label: "二季度初", value: "2026-04-01" }
        ]
      };
    case "Input":
      return { ...base, label: `${prefix}参考编号`, placeholder: "请输入参考编号" };
    case "InputNumber":
      return { ...base, label: `${prefix}预算额度`, min: 0, max: kind === "profile" ? 5_000_000 : 2_000_000, step: 1000 };
    case "Mentions":
      return {
        ...base,
        label: `${prefix}协作成员`,
        prefixes: ["@"],
        options: [
          { label: "采购经理", value: "procurement-manager" },
          { label: "合规专员", value: "compliance-owner" }
        ]
      };
    case "Radio":
      return { ...base, label: `${prefix}合作方式`, options: [...commonOptions.cooperationModes] };
    case "Rate":
      return { ...base, label: `${prefix}质量门槛`, min: 1, max: 5, step: 1, defaultValue: kind === "profile" ? 4 : 3 };
    case "Select":
      return {
        ...base,
        label: `${prefix}采购品类`,
        options: kind === "policy" && conditional
          ? commonOptions.categories.filter((option) => {
            if (conditional.purchaseType === "goods") return option.value !== "professional-services";
            if (conditional.purchaseType === "services") return option.value === "professional-services";
            return true;
          })
          : [...commonOptions.categories]
      };
    case "Slider":
      return {
        ...base,
        label: `${prefix}交付周期`,
        min: 1,
        max: kind === "profile" ? 60 : 30,
        step: 1,
        marks: [
          { value: 1, label: "1天" },
          { value: kind === "profile" ? 60 : 30, label: kind === "profile" ? "60天" : "30天" }
        ],
        defaultValue: kind === "profile" ? [7, 30] : [3, 15]
      };
    case "Switch":
      return { ...base, label: `${prefix}允许加急`, defaultValue: kind === "policy" };
    case "TimePicker":
      return {
        ...base,
        label: `${prefix}交付时间`,
        format: "HH:mm",
        presets: [
          { label: "上午", value: "09:30" },
          { label: "下午", value: "14:30" }
        ]
      };
    case "Transfer":
      return {
        ...base,
        label: `${prefix}配套服务`,
        options: kind === "policy" && conditional
          ? commonOptions.services.filter((option) => {
            if (conditional.scenario === "urgent") return option.value !== "training";
            if (conditional.scenario === "innovation") return option.value !== "installation";
            return true;
          })
          : [...commonOptions.services]
      };
    case "TreeSelect":
      return { ...base, label: `${prefix}归属组织`, options: [...commonOptions.units] };
    case "Upload":
      return {
        ...base,
        label: `${prefix}附件`,
        accept: ["text/plain", "application/pdf", "image/png"],
        maxFiles: 5,
        maxBytes: 262_144
      };
    case "Textarea":
      return { ...base, label: `${prefix}补充说明`, placeholder: "请填写交付边界与注意事项", min: 1, max: 1000 };
  }
}

export function getWorkbenchProfile(view: PageView): ControlMetadata[] {
  const qualifier = view === "table" ? "供应商检索" : "采购申请";
  return controlFamilies.map((family) => createControl(family, "profile", qualifier));
}

export function getProcurementPolicies(query: ConditionalMetadataQuery): ControlMetadata[] {
  const qualifier = `${scenarioNames[query.scenario]}${purchaseTypeNames[query.purchaseType]}`;
  return controlFamilies.map((family) => createControl(family, "policy", qualifier, query));
}

export const internalControlCoverage = {
  catalogVersion: "2026-07" as const,
  views: [
    {
      view: "table" as const,
      controlFamilies: [...controlFamilies],
      configurationScopes: ["bootstrap", "onDemand"] as const
    },
    {
      view: "form" as const,
      controlFamilies: [...controlFamilies],
      configurationScopes: ["local", "bootstrap", "onDemand"] as const
    }
  ],
  tableInteractions: {
    localOptions: ["procurementScenario", "serviceProvince"] as const,
    onDemandOptions: ["purchaseTypeByScenario", "serviceCityByProvince", "procurementPolicy"] as const
  },
  formInteractions: {
    localOptions: ["procurementScenario"] as const,
    onDemandOptions: ["purchaseTypeByScenario", "departmentByScenarioAndType", "procurementPolicy"] as const
  }
};
