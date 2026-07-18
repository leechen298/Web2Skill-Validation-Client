import { readFile } from "node:fs/promises";
import path from "node:path";
import request from "supertest";
import { describe, expect, test } from "vitest";
import { createApp } from "../../apps/server/src/app.js";
import { internalControlCoverage } from "../../apps/server/src/catalog.js";
import { querySuppliers } from "../../apps/server/src/suppliers.js";
import { baseApplicationControls } from "../../apps/web/src/base-application.js";
import { purchaseTypesForScenario, serviceProvinceOptions } from "../../apps/web/src/config.js";
import {
  ConditionalMetadataResponseSchema,
  InternalCoverageSchema,
  PageMetadataResponseSchema,
  ProcurementCreateResponseSchema,
  ProcurementValidationResponseSchema,
  ServiceCityResponseSchema,
  SupplierDetailResponseSchema,
  SupplierListResponseSchema,
  UploadResponseSchema,
  controlFamilies,
  type ProcurementRequest,
  type SupplierQuery
} from "../../packages/contracts/src/index.js";

const application: ProcurementRequest = {
  scenario: "routine",
  purchaseType: "goods",
  requestTitle: "华东仓储设备补充采购",
  requesterName: "测试申请人",
  departmentCode: "DPT-101",
  estimatedAmount: 250000,
  sections: {
    baseApplication: {
      suggestedSupplier: "上海办公设备伙伴01",
      categoryPath: ["office-equipment", "device"],
      complianceRequirements: ["quality"],
      priorityColor: "#1677FF",
      neededDate: "2026-08-15",
      requestTitle: "仓储扫描设备",
      estimatedAmount: 200000,
      stakeholderMentions: "@procurement-manager",
      procurementMode: "direct",
      importanceRating: 4,
      costCenter: "group-procurement",
      budgetRange: [100000, 300000],
      urgentDelivery: false,
      deliveryTime: "09:30",
      evaluationMembers: ["procurement-manager"],
      ownerDepartment: "east-operations",
      attachments: [],
      justification: "用于补充华东仓库的日常扫描设备。"
    },
    organizationProfile: {
      preferredPartner: "profile-recommended-a",
      operatingRegion: ["east", "shanghai"],
      requiredCertifications: ["quality"],
      identityColor: "#1677FF",
      agreementExpiry: "2026-09-30",
      organizationReference: "ORG-2026-001",
      annualCapacity: 800000,
      relationshipManagers: "@compliance-owner",
      cooperationModel: "direct",
      minimumQualityRating: 4,
      primaryCategory: "office-equipment",
      leadTimeWindow: [7, 30],
      supportsRush: true,
      serviceStartTime: "09:30",
      servicePortfolio: ["installation"],
      responsibleUnit: "east-operations",
      qualificationFiles: [],
      organizationNotes: "供应商组织信息已完成本地复核。"
    },
    scenarioRequirements: {
      policySupplier: "policy-recommended-a",
      eligibleRegion: ["east", "shanghai"],
      mandatoryCredentials: ["quality"],
      riskColor: "#2F855A",
      policyEffectiveDate: "2026-07-31",
      policyReference: "POL-2026-001",
      spendLimit: 300000,
      approvalParticipants: "@procurement-manager",
      sourcingRoute: "direct",
      riskToleranceRating: 3,
      policyCategory: "office-equipment",
      permittedLeadTime: [3, 15],
      expediteApproved: true,
      deliveryCutoff: "14:30",
      requiredServices: ["installation"],
      approverUnit: "group-procurement",
      supportingDocuments: [],
      specialTerms: "按常规采购政策完成交付与验收。"
    }
  }
};

describe("procurement workbench API", () => {
  const app = createApp();

  test("keeps the 18-family by 3-origin coverage internal", async () => {
    expect(controlFamilies).toHaveLength(18);
    expect(InternalCoverageSchema.parse(internalControlCoverage)).toEqual(internalControlCoverage);
    expect(baseApplicationControls.map((control) => control.family)).toEqual(controlFamilies);
    expect(internalControlCoverage.views.find((view) => view.view === "table")?.configurationScopes).toEqual(["bootstrap", "onDemand"]);
    expect(internalControlCoverage.views.find((view) => view.view === "form")?.configurationScopes).toEqual(["local", "bootstrap", "onDemand"]);
    expect(internalControlCoverage.tableInteractions.localOptions).toEqual(["procurementScenario", "purchaseTypeByScenario", "serviceProvince"]);
    expect(internalControlCoverage.tableInteractions.onDemandOptions).toEqual(["serviceCityByProvince", "procurementPolicy"]);
    await request(app).get("/api/coverage").expect(404, { error: { code: "NOT_FOUND" } });
  });

  test("keeps fixed and locally-linked options in frontend JavaScript", () => {
    expect(serviceProvinceOptions.map((option) => option.value)).toEqual(["shanghai", "jiangsu", "guangdong", "zhejiang"]);
    expect(purchaseTypesForScenario("routine").map((option) => option.value)).toEqual(["goods", "services", "framework"]);
    expect(purchaseTypesForScenario("urgent").map((option) => option.value)).toEqual(["goods", "services"]);
    expect(purchaseTypesForScenario("innovation").map((option) => option.value)).toEqual(["services", "framework"]);
    expect(purchaseTypesForScenario()).toEqual([]);
  });

  test("returns business context and policies without origin-answer fields", async () => {
    const context = await request(app).get("/api/workbench/context?view=form").expect(200);
    const parsedContext = PageMetadataResponseSchema.parse(context.body);
    expect(parsedContext.profile).toHaveLength(18);
    expect(parsedContext.profile.map((control) => control.family)).toEqual(controlFamilies);

    const policies = await request(app)
      .get("/api/procurement/policies?scenario=routine&purchaseType=goods")
      .expect(200);
    const parsedPolicies = ConditionalMetadataResponseSchema.parse(policies.body);
    expect(parsedPolicies.policies).toHaveLength(18);
    expect(parsedPolicies.policies.map((control) => control.family)).toEqual(controlFamilies);

    const servicePolicies = await request(app)
      .get("/api/procurement/policies?scenario=routine&purchaseType=services")
      .expect(200);
    const goodsCategories = parsedPolicies.policies.find((control) => control.family === "Select")?.options?.map((option) => option.value);
    const serviceCategories = ConditionalMetadataResponseSchema.parse(servicePolicies.body).policies
      .find((control) => control.family === "Select")?.options?.map((option) => option.value);
    expect(goodsCategories).toEqual(["office-equipment", "production-material"]);
    expect(serviceCategories).toEqual(["professional-services"]);

    for (const body of [context.body, policies.body]) {
      const serialized = JSON.stringify(body);
      expect(serialized).not.toMatch(/validation|golden|dataSource|bootstrap|onDemand/i);
    }
  });

  test("loads service cities only for a selected province", async () => {
    const response = await request(app)
      .get("/api/service-locations/cities?province=shanghai")
      .expect(200);
    const parsed = ServiceCityResponseSchema.parse(response.body);
    expect(parsed.cities.map((city) => city.value)).toEqual([
      "shanghai-pudong",
      "shanghai-minhang",
      "shanghai-jiading",
    ]);
    await request(app)
      .get("/api/service-locations/cities?province=unknown")
      .expect(400, { error: { code: "INVALID_REQUEST" } });
  });

  test("queries, sorts, paginates and expands supplier data", async () => {
    const unfiltered = await request(app).get("/api/suppliers?page=1&pageSize=10").expect(200);
    expect(SupplierListResponseSchema.parse(unfiltered.body).total).toBe(48);

    const filtered = await request(app)
      .get("/api/suppliers?scenario=routine&purchaseType=goods&serviceProvince=shanghai&serviceCity=shanghai-pudong&page=1&pageSize=10")
      .expect(200);
    const parsedFiltered = SupplierListResponseSchema.parse(filtered.body);
    expect(parsedFiltered.total).toBe(2);
    expect(parsedFiltered.items.every((supplier) => (
      supplier.scenario === "routine" &&
      supplier.purchaseType === "goods" &&
      supplier.region === "上海" &&
      supplier.serviceCity === "浦东新区"
    ))).toBe(true);

    const list = await request(app)
      .get("/api/suppliers?page=2&pageSize=5&sortBy=qualityScore&sortOrder=descend")
      .expect(200);
    const parsed = SupplierListResponseSchema.parse(list.body);
    expect(parsed.page).toBe(2);
    expect(parsed.items).toHaveLength(5);
    expect(parsed.items[0]?.qualityScore).toBeGreaterThanOrEqual(parsed.items[1]?.qualityScore ?? 0);

    const detail = await request(app).get(`/api/suppliers/${parsed.items[0]?.id}`).expect(200);
    expect(SupplierDetailResponseSchema.parse(detail.body).supplier.id).toBe(parsed.items[0]?.id);
  });

  test("applies every specialized filter that the table sends", () => {
    const defaults: SupplierQuery = {
      page: 1,
      pageSize: 50,
      sortBy: "registeredAt",
      sortOrder: "descend",
    };
    const totalFor = (filter: Partial<SupplierQuery>) => querySuppliers({ ...defaults, ...filter }).total;
    expect(totalFor({ spendLimit: 700_000 })).toBeLessThan(48);
    expect(totalFor({ deliveryTime: "09:30" })).toBeLessThan(48);
    expect(totalFor({ stakeholderMention: "@procurement-manager" })).toBeLessThan(48);
    expect(totalFor({ brandColor: "#1677FF" })).toBeLessThan(48);
    expect(totalFor({ attachmentToken: "upl_example" })).toBeLessThan(48);
    expect(totalFor({ keyword: "稳定交付" })).toBe(48);
  });

  test("validates and creates a deterministic procurement request", async () => {
    const validation = await request(app)
      .post("/api/procurement-requests/validate")
      .send(application)
      .expect(200);
    expect(ProcurementValidationResponseSchema.parse(validation.body).valid).toBe(true);

    const created = await request(app)
      .post("/api/procurement-requests")
      .send(application)
      .expect(201);
    expect(ProcurementCreateResponseSchema.parse(created.body).status).toBe("CREATED");

    await request(app)
      .post("/api/procurement-requests")
      .send(application)
      .expect(409, { error: { code: "CONFLICT" } });
  });

  test("accepts only bounded safe upload fixtures", async () => {
    const fixture = path.resolve("fixtures/procurement-note.txt");
    const response = await request(app)
      .post("/api/uploads")
      .attach("file", await readFile(fixture), { filename: "procurement-note.txt", contentType: "text/plain" })
      .expect(201);
    expect(UploadResponseSchema.parse(response.body).status).toBe("READY");

    const rejected = await request(app)
      .post("/api/uploads")
      .attach("file", Buffer.from("not allowed"), { filename: "payload.bin", contentType: "application/octet-stream" })
      .expect(415);
    expect(rejected.body).toEqual({ error: { code: "UNSUPPORTED_MEDIA_TYPE" } });
  });

  test("returns only closed error codes", async () => {
    const response = await request(app).get("/api/workbench/context?view=unknown").expect(400);
    expect(response.body).toEqual({ error: { code: "INVALID_REQUEST" } });
    expect(JSON.stringify(response.body)).not.toMatch(/message|stack|path/i);
  });
});
