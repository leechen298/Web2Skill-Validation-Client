import type { SupplierDetail, SupplierQuery, SupplierSummary } from "../../../packages/contracts/src/index.js";
import { findServiceCityLabel, getServiceCities } from "./locations.js";

const categories = ["office-equipment", "professional-services", "production-material"] as const;
const categoryNames: Record<(typeof categories)[number], string> = {
  "office-equipment": "办公设备",
  "professional-services": "专业服务",
  "production-material": "生产物料"
};
const regions = ["上海", "江苏", "广东", "浙江"] as const;
const statuses = ["ACTIVE", "ACTIVE", "REVIEW", "SUSPENDED"] as const;
const risks = ["LOW", "LOW", "MEDIUM", "HIGH"] as const;
const modes = ["direct", "platform", "joint"] as const;
const regionCodes: Record<string, string> = {
  shanghai: "上海",
  jiangsu: "江苏",
  guangdong: "广东",
  zhejiang: "浙江"
};
const scenarios = ["routine", "urgent", "innovation"] as const;
const purchaseTypes = ["goods", "services", "framework"] as const;
const provinceCodes = ["shanghai", "jiangsu", "guangdong", "zhejiang"] as const;
const deliveryCutoffs = ["09:30", "14:30", "16:00"] as const;
const stakeholderMentions = ["procurement-manager", "compliance-owner"] as const;
const brandColors = ["#1677FF", "#2F855A", "#FA8C16"] as const;

type SupplierRecord = SupplierDetail & {
  contractLimit: number;
  deliveryCutoff: string;
  stakeholderMention: string;
  brandColor: string;
  hasQualificationFiles: boolean;
};

export const suppliers: SupplierRecord[] = Array.from({ length: 48 }, (_, index) => {
  const ordinal = index + 1;
  const category = categories[index % categories.length] ?? categories[0];
  const region = regions[index % regions.length] ?? regions[0];
  const suffix = String(ordinal).padStart(3, "0");
  const provinceCode = provinceCodes[index % provinceCodes.length] ?? "shanghai";
  const cityOptions = getServiceCities(provinceCode);
  const serviceCity = cityOptions[Math.floor(index / provinceCodes.length) % cityOptions.length]?.label ?? cityOptions[0]?.label ?? region;

  return {
    id: `SUP-${suffix}`,
    code: `VND-${String(1000 + ordinal)}`,
    name: `${region}${categoryNames[category]}伙伴${String(ordinal).padStart(2, "0")}`,
    category,
    region,
    serviceCity,
    scenario: scenarios[index % scenarios.length] ?? "routine",
    purchaseType: purchaseTypes[Math.floor(index / scenarios.length) % purchaseTypes.length] ?? "goods",
    contractLimit: 100_000 + (index % 8) * 100_000,
    deliveryCutoff: deliveryCutoffs[index % deliveryCutoffs.length] ?? "09:30",
    stakeholderMention: stakeholderMentions[index % stakeholderMentions.length] ?? "procurement-manager",
    brandColor: brandColors[index % brandColors.length] ?? "#1677FF",
    hasQualificationFiles: index % 2 === 0,
    status: statuses[index % statuses.length] ?? "ACTIVE",
    riskLevel: risks[index % risks.length] ?? "LOW",
    registeredAt: `2026-${String((index % 6) + 1).padStart(2, "0")}-${String((index % 27) + 1).padStart(2, "0")}`,
    leadTimeDays: 7 + (index % 24),
    qualityScore: Number((4 + (index % 8) * 0.1).toFixed(1)),
    annualCapacity: 50_000 + index * 7_500,
    supportsUrgent: index % 3 !== 0,
    address: `${region}示范区采购路${100 + ordinal}号`,
    contactName: `业务联系人${String((index % 8) + 1).padStart(2, "0")}`,
    contactPhone: `1380000${String(1000 + ordinal).slice(-4)}`,
    certifications: index % 2 === 0 ? ["quality", "environment"] : ["quality", "security"],
    serviceTags: index % 3 === 0 ? ["installation", "maintenance"] : ["training", "maintenance"],
    cooperationMode: modes[index % modes.length] ?? "direct",
    ownerUnit: index % 2 === 0 ? "east-operations" : "south-operations",
    summary: "具备稳定交付能力，并按企业采购流程完成周期复核。"
  };
});

function includesEvery(haystack: readonly string[], needles: readonly string[] | undefined): boolean {
  return needles === undefined || needles.every((needle) => haystack.includes(needle));
}

export function querySuppliers(query: SupplierQuery): {
  items: SupplierSummary[];
  total: number;
  page: number;
  pageSize: number;
  sort: { by: SupplierQuery["sortBy"]; order: SupplierQuery["sortOrder"] };
} {
  const regionValue = query.regionPath?.at(-1);
  const region = regionValue ? (regionCodes[regionValue] ?? regionValue) : undefined;
  const [minimumLeadTime, maximumLeadTime] = query.leadTimeRange ?? [undefined, undefined];
  const keyword = query.keyword?.toLocaleLowerCase("zh-CN");
  const serviceProvince = query.serviceProvince ? regionCodes[query.serviceProvince] : undefined;
  const serviceCity = query.serviceCity ? findServiceCityLabel(query.serviceCity) : undefined;
  const stakeholderMention = query.stakeholderMention?.replace(/^@/, "");

  const filtered = suppliers.filter((supplier) => {
    if (keyword && !`${supplier.name} ${supplier.code} ${supplier.summary}`.toLocaleLowerCase("zh-CN").includes(keyword)) return false;
    if (query.recommendation?.endsWith("recommended-a") && Number(supplier.id.slice(-3)) % 2 === 0) return false;
    if (query.recommendation?.endsWith("recommended-b") && Number(supplier.id.slice(-3)) % 2 !== 0) return false;
    if (query.recommendation && !query.recommendation.includes("recommended-") && !supplier.name.includes(query.recommendation) && !supplier.code.includes(query.recommendation)) return false;
    if (query.minCapacity !== undefined && supplier.annualCapacity < query.minCapacity) return false;
    if (query.spendLimit !== undefined && supplier.contractLimit < query.spendLimit) return false;
    if (query.category && supplier.category !== query.category) return false;
    if (query.scenario && supplier.scenario !== query.scenario) return false;
    if (query.purchaseType && supplier.purchaseType !== query.purchaseType) return false;
    if (serviceProvince && supplier.region !== serviceProvince) return false;
    if (serviceCity && supplier.serviceCity !== serviceCity) return false;
    if (region && !supplier.region.includes(region) && region !== supplier.region) return false;
    if (!includesEvery(supplier.certifications, query.certifications)) return false;
    if (query.cooperationMode && supplier.cooperationMode !== query.cooperationMode) return false;
    if (query.registeredFrom && supplier.registeredAt < query.registeredFrom) return false;
    if (query.registeredTo && supplier.registeredAt > query.registeredTo) return false;
    if (query.deliveryTime && supplier.deliveryCutoff > query.deliveryTime) return false;
    if (query.ownerUnit && query.ownerUnit !== "group-procurement" && supplier.ownerUnit !== query.ownerUnit) return false;
    if (!includesEvery(supplier.serviceTags, query.serviceTags)) return false;
    if (stakeholderMention && supplier.stakeholderMention !== stakeholderMention) return false;
    if (query.qualityRating !== undefined && supplier.qualityScore < query.qualityRating) return false;
    if (minimumLeadTime !== undefined && supplier.leadTimeDays < minimumLeadTime) return false;
    if (maximumLeadTime !== undefined && supplier.leadTimeDays > maximumLeadTime) return false;
    if (query.urgent !== undefined && supplier.supportsUrgent !== query.urgent) return false;
    if (query.brandColor && supplier.brandColor.toLowerCase() !== query.brandColor.toLowerCase()) return false;
    if (query.attachmentToken && !supplier.hasQualificationFiles) return false;
    return true;
  });

  const sortBy = query.sortBy;
  const direction = query.sortOrder === "ascend" ? 1 : -1;
  filtered.sort((left, right) => {
    const leftValue = left[sortBy];
    const rightValue = right[sortBy];
    if (leftValue === rightValue) return left.id.localeCompare(right.id);
    return (leftValue < rightValue ? -1 : 1) * direction;
  });

  const start = (query.page - 1) * query.pageSize;
  return {
    items: filtered.slice(start, start + query.pageSize).map((supplier) => ({
      id: supplier.id,
      code: supplier.code,
      name: supplier.name,
      category: supplier.category,
      region: supplier.region,
      serviceCity: supplier.serviceCity,
      scenario: supplier.scenario,
      purchaseType: supplier.purchaseType,
      status: supplier.status,
      riskLevel: supplier.riskLevel,
      registeredAt: supplier.registeredAt,
      leadTimeDays: supplier.leadTimeDays,
      qualityScore: supplier.qualityScore,
      annualCapacity: supplier.annualCapacity,
      supportsUrgent: supplier.supportsUrgent
    })),
    total: filtered.length,
    page: query.page,
    pageSize: query.pageSize,
    sort: { by: sortBy, order: query.sortOrder }
  };
}

export function findSupplier(id: string): SupplierDetail | undefined {
  const record = suppliers.find((supplier) => supplier.id === id);
  if (!record) return undefined;
  const {
    contractLimit: _contractLimit,
    deliveryCutoff: _deliveryCutoff,
    stakeholderMention: _stakeholderMention,
    brandColor: _brandColor,
    hasQualificationFiles: _hasQualificationFiles,
    ...supplier
  } = record;
  return supplier;
}
