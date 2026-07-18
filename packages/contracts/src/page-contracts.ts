import { z } from "zod";

export const ControlFamilySchema = z.enum([
  "AutoComplete",
  "Cascader",
  "Checkbox",
  "ColorPicker",
  "DatePicker",
  "Input",
  "InputNumber",
  "Mentions",
  "Radio",
  "Rate",
  "Select",
  "Slider",
  "Switch",
  "TimePicker",
  "Transfer",
  "TreeSelect",
  "Upload",
  "Textarea"
]);

export const controlFamilies = ControlFamilySchema.options;

export const PageViewSchema = z.enum(["table", "form"]);
export const ScenarioSchema = z.enum(["routine", "urgent", "innovation"]);
export const PurchaseTypeSchema = z.enum(["goods", "services", "framework"]);
export const ServiceProvinceSchema = z.enum(["shanghai", "jiangsu", "guangdong", "zhejiang"]);
export const ServiceCitySchema = z.enum([
  "shanghai-pudong", "shanghai-minhang", "shanghai-jiading",
  "jiangsu-nanjing", "jiangsu-suzhou", "jiangsu-wuxi",
  "guangdong-guangzhou", "guangdong-shenzhen", "guangdong-foshan",
  "zhejiang-hangzhou", "zhejiang-ningbo", "zhejiang-jiaxing"
]);
export const ConfigurationScopeSchema = z.enum(["local", "bootstrap", "onDemand"]);

export const MetadataOptionSchema = z.strictObject({
  label: z.string().min(1).max(80),
  value: z.string().min(1).max(80),
  parentValue: z.string().min(1).max(80).optional(),
  disabled: z.boolean().optional()
});

const DefaultValueSchema = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.string()),
  z.tuple([z.number(), z.number()])
]);

export const ControlMetadataSchema = z.strictObject({
  fieldKey: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  family: ControlFamilySchema,
  label: z.string().min(1).max(80),
  required: z.boolean(),
  placeholder: z.string().max(120).optional(),
  options: z.array(MetadataOptionSchema).max(100).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  step: z.number().positive().optional(),
  format: z.string().max(40).optional(),
  marks: z.array(z.strictObject({ value: z.number(), label: z.string().max(30) })).max(20).optional(),
  presets: z.array(z.strictObject({ label: z.string().max(40), value: z.string().max(40) })).max(20).optional(),
  accept: z.array(z.string().max(80)).max(20).optional(),
  maxFiles: z.number().int().positive().max(10).optional(),
  maxBytes: z.number().int().positive().max(10_000_000).optional(),
  prefixes: z.array(z.string().min(1).max(3)).max(5).optional(),
  defaultValue: DefaultValueSchema.optional()
});

export const PageMetadataResponseSchema = z.strictObject({
  requestId: z.string().regex(/^ctx_(table|form)_202607$/),
  view: PageViewSchema,
  profile: z.array(ControlMetadataSchema).length(controlFamilies.length)
});

export const ConditionalMetadataQuerySchema = z.strictObject({
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema
});

export const ConditionalMetadataResponseSchema = z.strictObject({
  requestId: z.string().regex(/^pol_(table|form)_(routine|urgent|innovation)_(goods|services|framework)_(catalog|DPT-\d{3})_202607$/),
  view: PageViewSchema,
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  policies: z.array(ControlMetadataSchema).length(controlFamilies.length)
});

export const ProcurementPolicyQuerySchema = z.strictObject({
  view: PageViewSchema,
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/),
  departmentCode: z.string().regex(/^DPT-\d{3}$/).optional(),
  departmentOptionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/).optional()
}).superRefine((query, context) => {
  const hasDepartment = query.departmentCode !== undefined && query.departmentOptionSetId !== undefined;
  if (query.view === "form" && !hasDepartment) {
    context.addIssue({ code: "custom", message: "form policy requires department selection" });
  }
  if (query.view === "table" && (query.departmentCode !== undefined || query.departmentOptionSetId !== undefined)) {
    context.addIssue({ code: "custom", message: "table policy cannot include department selection" });
  }
});

export const PurchaseTypeOptionsQuerySchema = z.strictObject({
  scenario: ScenarioSchema
});

export const PurchaseTypeOptionsResponseSchema = z.strictObject({
  requestId: z.string().regex(/^opt_purchase_types_(routine|urgent|innovation)_202607$/),
  optionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/),
  scenario: ScenarioSchema,
  options: z.array(MetadataOptionSchema).min(1).max(10)
});

export const DepartmentOptionsQuerySchema = z.strictObject({
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/)
});

export const DepartmentOptionsResponseSchema = z.strictObject({
  requestId: z.string().regex(/^opt_departments_(routine|urgent|innovation)_(goods|services|framework)_202607$/),
  optionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/),
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  options: z.array(MetadataOptionSchema).min(1).max(20)
});

export const ServiceCityQuerySchema = z.strictObject({
  province: ServiceProvinceSchema
});

export const ServiceCityResponseSchema = z.strictObject({
  requestId: z.string().regex(/^loc_(shanghai|jiangsu|guangdong|zhejiang)_202607$/),
  optionSetId: z.string().regex(/^cityset_(shanghai|jiangsu|guangdong|zhejiang)_202607$/),
  province: ServiceProvinceSchema,
  cities: z.array(MetadataOptionSchema).min(1).max(20)
});

const firstString = (value: unknown): unknown =>
  Array.isArray(value) && value.length === 1 ? value[0] : value;

const OptionalQueryStringSchema = z.preprocess(
  firstString,
  z.string().trim().min(1).max(120).optional()
);

const OptionalQueryNumberSchema = (schema: z.ZodNumber) =>
  z.preprocess(
    (value) => {
      const normalized = firstString(value);
      return normalized === undefined ? undefined : normalized;
    },
    z.coerce.number().pipe(schema).optional()
  );

const OptionalQueryBooleanSchema = z.preprocess((value) => {
  const normalized = firstString(value);
  if (normalized === undefined) return undefined;
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  return normalized;
}, z.boolean().optional());

const OptionalCsvSchema = z.preprocess((value) => {
  const normalized = firstString(value);
  if (normalized === undefined) return undefined;
  if (typeof normalized !== "string") return normalized;
  return normalized.split(",").map((part) => part.trim()).filter(Boolean);
}, z.array(z.string().min(1).max(80)).max(20).optional());

const OptionalRangeSchema = z.preprocess((value) => {
  const normalized = firstString(value);
  if (normalized === undefined) return undefined;
  if (typeof normalized !== "string") return normalized;
  return normalized.split(",").map(Number);
}, z.tuple([z.number().nonnegative(), z.number().nonnegative()]).optional());

export const SupplierQuerySchema = z.strictObject({
  keyword: OptionalQueryStringSchema,
  recommendation: OptionalQueryStringSchema,
  minCapacity: OptionalQueryNumberSchema(z.number().nonnegative()),
  spendLimit: OptionalQueryNumberSchema(z.number().nonnegative()),
  category: OptionalQueryStringSchema,
  regionPath: OptionalCsvSchema,
  certifications: OptionalCsvSchema,
  cooperationMode: OptionalQueryStringSchema,
  registeredFrom: z.preprocess(firstString, z.string().date().optional()),
  registeredTo: z.preprocess(firstString, z.string().date().optional()),
  deliveryTime: z.preprocess(firstString, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional()),
  ownerUnit: OptionalQueryStringSchema,
  serviceTags: OptionalCsvSchema,
  stakeholderMention: OptionalQueryStringSchema,
  qualityRating: OptionalQueryNumberSchema(z.number().min(0).max(5)),
  leadTimeRange: OptionalRangeSchema,
  urgent: OptionalQueryBooleanSchema,
  brandColor: z.preprocess(firstString, z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional()),
  attachmentToken: OptionalQueryStringSchema,
  scenario: z.preprocess(firstString, ScenarioSchema.optional()),
  purchaseType: z.preprocess(firstString, PurchaseTypeSchema.optional()),
  serviceProvince: z.preprocess(firstString, ServiceProvinceSchema.optional()),
  serviceCity: z.preprocess(firstString, ServiceCitySchema.optional()),
  purchaseTypeOptionSetId: z.preprocess(firstString, z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/).optional()),
  serviceCityOptionSetId: z.preprocess(firstString, z.string().regex(/^cityset_(shanghai|jiangsu|guangdong|zhejiang)_202607$/).optional()),
  policyRequestId: z.preprocess(firstString, z.string().regex(/^pol_table_(routine|urgent|innovation)_(goods|services|framework)_catalog_202607$/).optional()),
  page: OptionalQueryNumberSchema(z.number().int().min(1).max(1000)).default(1),
  pageSize: OptionalQueryNumberSchema(z.number().int().min(1).max(50)).default(10),
  sortBy: z.preprocess(firstString, z.enum(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]).optional()).default("registeredAt"),
  sortOrder: z.preprocess(firstString, z.enum(["ascend", "descend"]).optional()).default("descend")
});

export const SupplierSummarySchema = z.strictObject({
  id: z.string().regex(/^SUP-\d{3}$/),
  code: z.string().regex(/^VND-\d{4}$/),
  name: z.string().min(1).max(80),
  category: z.string().min(1).max(40),
  region: z.string().min(1).max(40),
  serviceCity: z.string().min(1).max(40),
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  status: z.enum(["ACTIVE", "REVIEW", "SUSPENDED"]),
  riskLevel: z.enum(["LOW", "MEDIUM", "HIGH"]),
  registeredAt: z.string().date(),
  leadTimeDays: z.number().int().positive(),
  qualityScore: z.number().min(0).max(5),
  annualCapacity: z.number().int().nonnegative(),
  supportsUrgent: z.boolean()
});

export const SupplierDetailSchema = SupplierSummarySchema.extend({
  address: z.string().min(1).max(160),
  contactName: z.string().min(1).max(40),
  contactPhone: z.string().regex(/^1\d{10}$/),
  certifications: z.array(z.string().min(1).max(40)).max(10),
  serviceTags: z.array(z.string().min(1).max(40)).max(10),
  cooperationMode: z.enum(["direct", "platform", "joint"]),
  ownerUnit: z.string().min(1).max(60),
  summary: z.string().min(1).max(300)
});

export const SupplierListResponseSchema = z.strictObject({
  items: z.array(SupplierSummarySchema),
  total: z.number().int().nonnegative(),
  page: z.number().int().positive(),
  pageSize: z.number().int().positive(),
  sort: z.strictObject({
    by: z.enum(["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"]),
    order: z.enum(["ascend", "descend"])
  })
});

export const SupplierDetailResponseSchema = z.strictObject({ supplier: SupplierDetailSchema });

const SuggestedValueSchema = z.string().trim().min(1).max(120);
const HierarchyPathSchema = z.array(z.string().min(1).max(80)).min(2).max(5);
const MultiChoiceSchema = z.array(z.string().min(1).max(80)).min(1).max(20);
const ColorSchema = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const DateSchema = z.string().date();
const ShortTextSchema = z.string().trim().min(1).max(120);
const AmountSchema = z.number().nonnegative().max(100_000_000);
const MentionsSchema = z.string().trim().min(2).max(240);
const SingleChoiceSchema = z.string().min(1).max(80);
const RatingSchema = z.number().min(0).max(5);
const RangeSchema = z.tuple([z.number().nonnegative(), z.number().nonnegative()]).refine(([from, to]) => from <= to);
const TimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const AttachmentTokensSchema = z.array(z.string().regex(/^upl_[a-f0-9]{16}$/)).max(5);
const LongTextSchema = z.string().trim().min(1).max(1000);

export const BaseApplicationSchema = z.strictObject({
  suggestedSupplier: SuggestedValueSchema,
  categoryPath: HierarchyPathSchema,
  complianceRequirements: MultiChoiceSchema,
  priorityColor: ColorSchema,
  neededDate: DateSchema,
  requestTitle: ShortTextSchema,
  estimatedAmount: AmountSchema,
  stakeholderMentions: MentionsSchema,
  procurementMode: SingleChoiceSchema,
  importanceRating: RatingSchema,
  costCenter: SingleChoiceSchema,
  budgetRange: RangeSchema,
  urgentDelivery: z.boolean(),
  deliveryTime: TimeSchema,
  evaluationMembers: MultiChoiceSchema,
  ownerDepartment: SingleChoiceSchema,
  attachments: AttachmentTokensSchema,
  justification: LongTextSchema
});

export const OrganizationProfileSchema = z.strictObject({
  preferredPartner: SuggestedValueSchema,
  operatingRegion: HierarchyPathSchema,
  requiredCertifications: MultiChoiceSchema,
  identityColor: ColorSchema,
  agreementExpiry: DateSchema,
  organizationReference: ShortTextSchema,
  annualCapacity: AmountSchema,
  relationshipManagers: MentionsSchema,
  cooperationModel: SingleChoiceSchema,
  minimumQualityRating: RatingSchema,
  primaryCategory: SingleChoiceSchema,
  leadTimeWindow: RangeSchema,
  supportsRush: z.boolean(),
  serviceStartTime: TimeSchema,
  servicePortfolio: MultiChoiceSchema,
  responsibleUnit: SingleChoiceSchema,
  qualificationFiles: AttachmentTokensSchema,
  organizationNotes: LongTextSchema
});

export const ScenarioRequirementsSchema = z.strictObject({
  policySupplier: SuggestedValueSchema,
  eligibleRegion: HierarchyPathSchema,
  mandatoryCredentials: MultiChoiceSchema,
  riskColor: ColorSchema,
  policyEffectiveDate: DateSchema,
  policyReference: ShortTextSchema,
  spendLimit: AmountSchema,
  approvalParticipants: MentionsSchema,
  sourcingRoute: SingleChoiceSchema,
  riskToleranceRating: RatingSchema,
  policyCategory: SingleChoiceSchema,
  permittedLeadTime: RangeSchema,
  expediteApproved: z.boolean(),
  deliveryCutoff: TimeSchema,
  requiredServices: MultiChoiceSchema,
  approverUnit: SingleChoiceSchema,
  supportingDocuments: AttachmentTokensSchema,
  specialTerms: LongTextSchema
});

export const ProcurementRequestSchema = z.strictObject({
  scenario: ScenarioSchema,
  purchaseType: PurchaseTypeSchema,
  requestTitle: z.string().trim().min(4).max(120),
  requesterName: z.string().trim().min(2).max(40),
  departmentCode: z.string().regex(/^DPT-\d{3}$/),
  estimatedAmount: z.number().positive().max(100_000_000),
  selectionContext: z.strictObject({
    purchaseTypeOptionSetId: z.string().regex(/^ptset_(routine|urgent|innovation)_202607$/),
    departmentOptionSetId: z.string().regex(/^deptset_(routine|urgent|innovation)_(goods|services|framework)_202607$/),
    policyRequestId: z.string().regex(/^pol_form_(routine|urgent|innovation)_(goods|services|framework)_DPT-\d{3}_202607$/)
  }),
  sections: z.strictObject({
    baseApplication: BaseApplicationSchema,
    organizationProfile: OrganizationProfileSchema,
    scenarioRequirements: ScenarioRequirementsSchema
  })
});

export const ProcurementValidationResponseSchema = z.strictObject({
  valid: z.literal(true),
  checkId: z.string().regex(/^chk_[a-f0-9]{16}$/),
  result: z.literal("ACCEPTABLE")
});

export const ProcurementCreateResponseSchema = z.strictObject({
  receiptId: z.string().regex(/^PR-[A-F0-9]{12}$/),
  status: z.literal("CREATED"),
  createdAt: z.string().datetime()
});

export const UploadResponseSchema = z.strictObject({
  token: z.string().regex(/^upl_[a-f0-9]{16}$/),
  fileName: z.string().min(1).max(120),
  mediaType: z.enum(["text/plain", "application/pdf", "image/png"]),
  size: z.number().int().positive().max(262_144),
  status: z.literal("READY")
});

export const ApiErrorCodeSchema = z.enum([
  "INVALID_REQUEST",
  "NOT_FOUND",
  "UNSUPPORTED_MEDIA_TYPE",
  "FILE_TOO_LARGE",
  "VALIDATION_FAILED",
  "CONFLICT",
  "INTERNAL_ERROR"
]);

export const ApiErrorResponseSchema = z.strictObject({
  error: z.strictObject({ code: ApiErrorCodeSchema })
});

export const InternalCoverageSchema = z.strictObject({
  catalogVersion: z.literal("2026-07"),
  views: z.array(z.strictObject({
    view: PageViewSchema,
    controlFamilies: z.array(ControlFamilySchema).length(controlFamilies.length),
    configurationScopes: z.array(ConfigurationScopeSchema).min(2).max(3)
  })).length(2),
  tableInteractions: z.strictObject({
    localOptions: z.tuple([
      z.literal("procurementScenario"),
      z.literal("serviceProvince")
    ]),
    onDemandOptions: z.tuple([
      z.literal("purchaseTypeByScenario"),
      z.literal("serviceCityByProvince"),
      z.literal("procurementPolicy")
    ])
  }),
  formInteractions: z.strictObject({
    localOptions: z.tuple([z.literal("procurementScenario")]),
    onDemandOptions: z.tuple([
      z.literal("purchaseTypeByScenario"),
      z.literal("departmentByScenarioAndType"),
      z.literal("procurementPolicy")
    ])
  })
});

export type ApiErrorCode = z.infer<typeof ApiErrorCodeSchema>;
export type ConditionalMetadataQuery = z.infer<typeof ConditionalMetadataQuerySchema>;
export type DepartmentOptionsQuery = z.infer<typeof DepartmentOptionsQuerySchema>;
export type ControlFamily = z.infer<typeof ControlFamilySchema>;
export type ControlMetadata = z.infer<typeof ControlMetadataSchema>;
export type BaseApplication = z.infer<typeof BaseApplicationSchema>;
export type OrganizationProfile = z.infer<typeof OrganizationProfileSchema>;
export type ScenarioRequirements = z.infer<typeof ScenarioRequirementsSchema>;
export type PageView = z.infer<typeof PageViewSchema>;
export type ProcurementRequest = z.infer<typeof ProcurementRequestSchema>;
export type PurchaseTypeOptionsQuery = z.infer<typeof PurchaseTypeOptionsQuerySchema>;
export type ServiceProvince = z.infer<typeof ServiceProvinceSchema>;
export type ServiceCity = z.infer<typeof ServiceCitySchema>;
export type SupplierDetail = z.infer<typeof SupplierDetailSchema>;
export type SupplierQuery = z.infer<typeof SupplierQuerySchema>;
export type SupplierSummary = z.infer<typeof SupplierSummarySchema>;
