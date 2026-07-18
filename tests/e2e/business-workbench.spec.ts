import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";

const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
const uploadFixture = path.join(repositoryRoot, "fixtures/procurement-note.txt");

async function selectByTestId(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).locator(".ant-select-selector").click();
  await page.locator(".ant-select-dropdown:visible").getByText(option, { exact: true }).click();
}

function inputByTestId(page: Page, testId: string) {
  return page.locator([
    `[data-testid="${testId}"] input`,
    `input[data-testid="${testId}"]`,
    `[data-testid="${testId}-field"] input`
  ].join(", ")).first();
}

function textareaByTestId(page: Page, testId: string) {
  return page.locator([
    `[data-testid="${testId}"] textarea`,
    `textarea[data-testid="${testId}"]`,
    `[data-testid="${testId}-field"] textarea`
  ].join(", ")).first();
}

interface BusinessSectionInput {
  prefix: string;
  autoCompleteKey: string;
  autoCompleteValue: string;
  cascaderKey: string;
  cascaderPath: [string, string];
  checkboxKey: string;
  checkboxOption: string;
  dateKey: string;
  datePreset: string;
  inputKey: string;
  inputValue: string;
  numberKey: string;
  numberValue: string;
  mentionsKey: string;
  mentionsValue: string;
  radioKey: string;
  radioOption: string;
  rateKey: string;
  rateValue: number;
  selectKey: string;
  selectOption: string;
  timeKey: string;
  timePreset: string;
  transferKey: string;
  transferOption: string;
  treeKey: string;
  treeOption: string;
  uploadKey?: string;
  textareaKey: string;
  textareaValue: string;
}

async function completeBusinessSection(page: Page, input: BusinessSectionInput) {
  const id = (key: string) => `${input.prefix}-${key}`;

  const autoComplete = inputByTestId(page, id(input.autoCompleteKey));
  await autoComplete.fill(input.autoCompleteValue.slice(0, -1));
  await page.locator(".ant-select-dropdown:visible .ant-select-item-option-content").filter({ hasText: input.autoCompleteValue }).click();

  await page.getByTestId(id(input.cascaderKey)).locator(".ant-select-selector").click();
  const cascader = page.locator(".ant-cascader-dropdown:visible");
  await cascader.getByText(input.cascaderPath[0], { exact: true }).click();
  await cascader.getByText(input.cascaderPath[1], { exact: true }).click();

  await page.getByTestId(id(input.checkboxKey)).getByText(input.checkboxOption, { exact: true }).click();

  const dateInput = inputByTestId(page, id(input.dateKey));
  await dateInput.click();
  await page.locator(".ant-picker-dropdown:visible").getByText(input.datePreset, { exact: true }).click();

  await inputByTestId(page, id(input.inputKey)).fill(input.inputValue);
  await inputByTestId(page, id(input.numberKey)).fill(input.numberValue);
  await textareaByTestId(page, id(input.mentionsKey)).fill(input.mentionsValue);
  await page.getByTestId(id(input.radioKey)).getByText(input.radioOption, { exact: true }).click();
  const rate = page.getByTestId(id(input.rateKey)).locator(".ant-rate-star");
  await rate.nth(input.rateValue === 1 ? 1 : 0).click();
  await rate.nth(input.rateValue - 1).click();
  await selectByTestId(page, id(input.selectKey), input.selectOption);

  const timeInput = inputByTestId(page, id(input.timeKey));
  await timeInput.click();
  await page.locator(".ant-picker-dropdown:visible").getByText(input.timePreset, { exact: true }).click();

  const transfer = page.getByTestId(id(input.transferKey));
  await transfer.locator(".ant-transfer-list").first().getByText(input.transferOption, { exact: true }).click();
  await transfer.locator(".ant-transfer-operation button").first().click();

  await page.getByTestId(id(input.treeKey)).locator(".ant-select-selector").click();
  await page.locator(".ant-select-dropdown:visible").getByText(input.treeOption, { exact: true }).click();

  if (input.uploadKey !== undefined) {
    const uploadResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/uploads" && response.request().method() === "POST");
    const upload = page.getByTestId(id(input.uploadKey));
    await upload.locator('input[type="file"]').setInputFiles(uploadFixture);
    expect((await uploadResponse).status()).toBe(201);
    await expect(upload.locator(".ant-upload-list-item-done")).toHaveCount(1);
  }

  await textareaByTestId(page, id(input.textareaKey)).fill(input.textareaValue);
}

test("public validation server does not expose private or non-frontend workspace files through /@fs", async ({ request }) => {
  const protectedFiles = [
    "validation/private/catalog.json",
    "packages/evaluator/src/local-evaluator.ts",
    "apps/server/src/app.ts",
    "package.json"
  ];

  for (const relativePath of protectedFiles) {
    const absolutePath = path.join(repositoryRoot, relativePath);
    const response = await request.get(encodeURI(`/@fs${absolutePath}`));
    expect(response.status(), relativePath).not.toBe(200);
    const body = await response.text();
    expect(body, relativePath).not.toContain("internalControlCoverage");
    expect(body, relativePath).not.toContain("enterprise-procurement");
  }
});

test("supplier directory loads initialization data before user-triggered policy data", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  await page.goto("/table");
  await expect(page.getByRole("heading", { name: "供应商目录" })).toBeVisible();
  await expect(page.getByTestId("supplier-profile-ready")).toBeVisible();
  await expect(page.getByTestId("supplier-result-summary")).toContainText("共找到 48 家供应商");
  await expect(page.getByTestId("supplier-linkage-explainer")).toContainText("通过接口加载可选采购类型");
  await expect(page.getByTestId("supplier-procurement-type").locator("input")).toBeDisabled();
  await expect(page.getByTestId("supplier-service-city").locator("input")).toBeDisabled();
  expect(requests.filter((url) => new URL(url).pathname === "/api/workbench/context")).toHaveLength(1);
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(0);
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/options/purchase-types")).toHaveLength(0);
  expect(requests.filter((url) => new URL(url).pathname === "/api/service-locations/cities")).toHaveLength(0);
  await expect(page.getByTestId("match-supplier-policy")).toBeDisabled();
  await expect(page.getByTestId("search-suppliers")).toBeEnabled();

  const purchaseTypeResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/procurement/options/purchase-types" && url.searchParams.get("scenario") === "routine";
  });
  await selectByTestId(page, "supplier-procurement-scenario", "常规采购");
  const purchaseTypePayload = await (await purchaseTypeResponse).json();
  expect(purchaseTypePayload.optionSetId).toBe("ptset_routine_202607");
  await expect(page.getByTestId("supplier-purchase-types-ready")).toBeVisible();
  await expect(page.getByTestId("supplier-procurement-type").locator("input")).toBeEnabled();
  await expect(page.getByTestId("search-suppliers")).toBeDisabled();
  await selectByTestId(page, "supplier-procurement-type", "货物采购");
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(0);

  const policyResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/procurement/policies"
      && url.searchParams.get("scenario") === "routine"
      && url.searchParams.get("purchaseType") === "goods";
  });
  await page.getByTestId("match-supplier-policy").click();
  const policy = await policyResponse;
  const policyUrl = new URL(policy.url());
  expect(policyUrl.searchParams.get("view")).toBe("table");
  expect(policyUrl.searchParams.get("purchaseTypeOptionSetId")).toBe("ptset_routine_202607");
  expect((await policy.json()).requestId).toBe("pol_table_routine_goods_catalog_202607");
  await expect(page.getByTestId("supplier-policy-ready")).toBeVisible();
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(1);

  const cityResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/service-locations/cities" && url.searchParams.get("province") === "shanghai";
  });
  await selectByTestId(page, "supplier-service-province", "上海");
  const city = await cityResponse;
  expect(city.status()).toBe(200);
  expect((await city.json()).optionSetId).toBe("cityset_shanghai_202607");
  await expect(page.getByTestId("supplier-service-cities-ready")).toContainText("3项");
  await expect(page.getByTestId("supplier-service-city").locator("input")).toBeEnabled();
  await selectByTestId(page, "supplier-service-city", "浦东新区");

  const supplierRequest = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/suppliers" && new URL(request.url()).searchParams.has("serviceCity"));
  await page.getByTestId("search-suppliers").click();
  const supplierUrl = new URL((await supplierRequest).url());
  expect(supplierUrl.searchParams.get("scenario")).toBe("routine");
  expect(supplierUrl.searchParams.get("purchaseType")).toBe("goods");
  expect(supplierUrl.searchParams.get("serviceProvince")).toBe("shanghai");
  expect(supplierUrl.searchParams.get("serviceCity")).toBe("shanghai-pudong");
  expect(supplierUrl.searchParams.get("purchaseTypeOptionSetId")).toBe("ptset_routine_202607");
  expect(supplierUrl.searchParams.get("serviceCityOptionSetId")).toBe("cityset_shanghai_202607");
  expect(supplierUrl.searchParams.get("policyRequestId")).toBe("pol_table_routine_goods_catalog_202607");
  await expect(page.getByTestId("supplier-result-summary")).toContainText("共找到 2 家供应商");
  const resultRows = page.getByTestId("supplier-table").locator("tbody tr.ant-table-row");
  await expect(resultRows).toHaveCount(2);
  for (const row of await resultRows.all()) {
    await expect(row).toContainText("浦东新区");
    await expect(row).toContainText("常规采购");
    await expect(row).toContainText("货物采购");
  }

  const sortResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/suppliers" && url.searchParams.get("sortBy") === "qualityScore";
  });
  await page.getByRole("columnheader", { name: /质量评分/ }).click();
  const sorted = await sortResponse;
  const sortedUrl = new URL(sorted.url());
  expect(sortedUrl.searchParams.get("purchaseTypeOptionSetId")).toBe("ptset_routine_202607");
  expect(sortedUrl.searchParams.get("serviceCityOptionSetId")).toBe("cityset_shanghai_202607");
  expect(sortedUrl.searchParams.get("policyRequestId")).toBe("pol_table_routine_goods_catalog_202607");
  const sortedPayload = await sorted.json();
  expect(sortedPayload.sort).toEqual({ by: "qualityScore", order: "ascend" });

  const detailRequest = page.waitForRequest((request) => new URL(request.url()).pathname.startsWith("/api/suppliers/SUP-"));
  await page.getByRole("button", { name: "Expand row" }).first().click();
  expect(decodeURIComponent(new URL((await detailRequest).url()).pathname)).toBe(`/api/suppliers/${sortedPayload.items[0].id}`);
  await expect(page.locator('[data-testid^="supplier-detail-"]')).toBeVisible();
});

test("asynchronous purchase-type and city linkage clear stale selections", async ({ page }) => {
  const cityRequests: string[] = [];
  const purchaseTypeRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/service-locations/cities") cityRequests.push(request.url());
    if (new URL(request.url()).pathname === "/api/procurement/options/purchase-types") purchaseTypeRequests.push(request.url());
  });

  await page.goto("/table");
  await expect(page.getByTestId("supplier-profile-ready")).toBeVisible();
  await selectByTestId(page, "supplier-procurement-scenario", "常规采购");
  await expect(page.getByTestId("supplier-purchase-types-ready")).toBeVisible();
  await selectByTestId(page, "supplier-procurement-type", "框架协议采购");
  await page.getByTestId("match-supplier-policy").click();
  await expect(page.getByTestId("supplier-policy-ready")).toBeVisible();

  await selectByTestId(page, "supplier-procurement-scenario", "紧急采购");
  await expect(page.getByTestId("supplier-procurement-type").locator(".ant-select-selection-item")).toHaveCount(0);
  await expect(page.getByTestId("supplier-policy-ready")).toHaveCount(0);
  await expect(page.getByTestId("supplier-purchase-types-ready")).toBeVisible();
  expect(purchaseTypeRequests.map((url) => new URL(url).searchParams.get("scenario"))).toEqual(["routine", "urgent"]);
  await page.getByTestId("supplier-procurement-type").click();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("货物采购", { exact: true })).toBeVisible();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("服务采购", { exact: true })).toBeVisible();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("框架协议采购", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await selectByTestId(page, "supplier-service-province", "上海");
  await expect(page.getByTestId("supplier-service-cities-ready")).toBeVisible();
  await selectByTestId(page, "supplier-service-city", "浦东新区");
  await selectByTestId(page, "supplier-service-province", "江苏");
  await expect(page.getByTestId("supplier-service-cities-ready")).toBeVisible();
  await expect(page.getByTestId("supplier-service-city").locator(".ant-select-selection-item")).toHaveCount(0);
  expect(cityRequests.map((url) => new URL(url).searchParams.get("province"))).toEqual(["shanghai", "jiangsu"]);
  await page.getByTestId("supplier-service-city").click();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("南京市", { exact: true })).toBeVisible();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("浦东新区", { exact: true })).toHaveCount(0);
});

test("procurement form renders 18 business fields for all three configuration origins", async ({ page }) => {
  const localFieldKeys = [
    "suggestedSupplier", "categoryPath", "complianceRequirements", "priorityColor",
    "neededDate", "requestTitle", "estimatedAmount", "stakeholderMentions",
    "procurementMode", "importanceRating", "costCenter", "budgetRange",
    "urgentDelivery", "deliveryTime", "evaluationMembers", "ownerDepartment",
    "attachments", "justification",
  ];
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  await page.goto("/form");
  await expect(page.getByRole("heading", { name: "采购申请与供应商准入" })).toBeVisible();
  await expect(page.getByTestId("form-linkage-explainer")).toContainText("采购类型再决定接口返回的申请部门");
  await expect(page.getByTestId("organization-profile-ready")).toBeVisible();
  await expect(page.getByTestId("purchase-application-fields").locator(".ant-form-item")).toHaveCount(18);
  for (const fieldKey of localFieldKeys) {
    const field = page.getByTestId(`purchase-application-${fieldKey}-field`);
    await expect(field).toBeAttached();
    expect(await field.locator(".ant-form-item-control *").count()).toBeGreaterThan(0);
  }
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(0);

  await page.getByRole("tab", { name: "组织合作档案" }).click();
  await expect(page.getByTestId("organization-profile-fields").locator(".ant-form-item")).toHaveCount(18);

  const purchaseTypesResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/procurement/options/purchase-types");
  await selectByTestId(page, "procurement-scenario", "常规采购");
  expect((await (await purchaseTypesResponse).json()).optionSetId).toBe("ptset_routine_202607");
  await expect(page.getByTestId("form-purchase-types-ready")).toBeVisible();
  const departmentsResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/procurement/options/departments");
  await selectByTestId(page, "procurement-type", "货物采购");
  const departments = await departmentsResponse;
  expect(new URL(departments.url()).searchParams.get("purchaseTypeOptionSetId")).toBe("ptset_routine_202607");
  expect((await departments.json()).optionSetId).toBe("deptset_routine_goods_202607");
  await expect(page.getByTestId("form-departments-ready")).toBeVisible();
  await selectByTestId(page, "department-code", "生产运营中心");
  const policyResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/procurement/policies");
  await page.getByTestId("match-project-policy").click();
  const policy = await policyResponse;
  const policyUrl = new URL(policy.url());
  expect(policyUrl.searchParams.get("view")).toBe("form");
  expect(policyUrl.searchParams.get("scenario")).toBe("routine");
  expect(policyUrl.searchParams.get("purchaseType")).toBe("goods");
  expect(policyUrl.searchParams.get("purchaseTypeOptionSetId")).toBe("ptset_routine_202607");
  expect(policyUrl.searchParams.get("departmentCode")).toBe("DPT-101");
  expect(policyUrl.searchParams.get("departmentOptionSetId")).toBe("deptset_routine_goods_202607");
  expect((await policy.json()).requestId).toBe("pol_form_routine_goods_DPT-101_202607");
  await expect(page.getByTestId("project-policy-ready")).toBeVisible();
  await expect(page.getByTestId("scenario-policy-fields").locator(".ant-form-item")).toHaveCount(18);
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(1);

  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toMatch(/validation|golden|data source|local|initial|conditional/i);
});

test("uploads local, initialized, and conditional attachments only in the separate UI matrix flow", async ({ page }) => {
  await page.goto("/form");
  await expect(page.getByTestId("organization-profile-ready")).toBeVisible();
  await selectByTestId(page, "procurement-scenario", "常规采购");
  await expect(page.getByTestId("form-purchase-types-ready")).toBeVisible();
  await selectByTestId(page, "procurement-type", "货物采购");
  await expect(page.getByTestId("form-departments-ready")).toBeVisible();
  await selectByTestId(page, "department-code", "生产运营中心");
  await page.getByTestId("match-project-policy").click();
  await expect(page.getByTestId("project-policy-ready")).toBeVisible();

  const uploads = [
    ["采购申请信息", "purchase-application-attachments"],
    ["组织合作档案", "organization-profile-qualificationFiles"],
    ["专项采购要求", "scenario-policy-supportingDocuments"],
  ] as const;
  for (const [tab, testId] of uploads) {
    await page.getByRole("tab", { name: tab }).click();
    const uploadResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/uploads" && response.request().method() === "POST");
    const upload = page.getByTestId(testId);
    await upload.locator('input[type="file"]').setInputFiles(uploadFixture);
    expect((await uploadResponse).status()).toBe(201);
    await expect(upload.locator(".ant-upload-list-item-done")).toHaveCount(1);
  }

  await expect(page.getByTestId("procurement-receipt")).toHaveCount(0);
});

test("procurement form completes all required groups, rejects stale in-flight checks, submits with the check binding, and invalidates stale policy state", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  await page.goto("/form");
  await expect(page.getByTestId("organization-profile-ready")).toBeVisible();
  await expect(page.getByTestId("procurement-type").locator("input")).toBeDisabled();

  await page.getByTestId("requester-name").fill("测试采购员");
  await selectByTestId(page, "procurement-scenario", "常规采购");
  await expect(page.getByTestId("form-purchase-types-ready")).toBeVisible();
  await expect(page.getByTestId("procurement-type").locator("input")).toBeEnabled();
  await selectByTestId(page, "procurement-type", "货物采购");
  await expect(page.getByTestId("form-departments-ready")).toBeVisible();
  await selectByTestId(page, "department-code", "生产运营中心");
  await page.getByTestId("match-project-policy").click();
  await expect(page.getByTestId("project-policy-ready")).toBeVisible();

  await page.getByRole("tab", { name: "采购申请信息" }).click();
  await completeBusinessSection(page, {
    prefix: "purchase-application",
    autoCompleteKey: "suggestedSupplier", autoCompleteValue: "华辰精密制造",
    cascaderKey: "categoryPath", cascaderPath: ["生产物料", "机械加工件"],
    checkboxKey: "complianceRequirements", checkboxOption: "质量体系认证",
    dateKey: "neededDate", datePreset: "本月底",
    inputKey: "requestTitle", inputValue: "第三季度生产线备件采购",
    numberKey: "estimatedAmount", numberValue: "500000",
    mentionsKey: "stakeholderMentions", mentionsValue: "@采购运营组",
    radioKey: "procurementMode", radioOption: "询比价",
    rateKey: "importanceRating", rateValue: 4,
    selectKey: "costCenter", selectOption: "生产运营中心",
    timeKey: "deliveryTime", timePreset: "上午收货",
    transferKey: "evaluationMembers", transferOption: "采购负责人",
    treeKey: "ownerDepartment", treeOption: "结构件事业部",
    textareaKey: "justification", textareaValue: "生产线设备维护所需备件，按既定准入和验收流程采购。"
  });

  await page.getByRole("tab", { name: "组织合作档案" }).click();
  await completeBusinessSection(page, {
    prefix: "organization-profile",
    autoCompleteKey: "preferredPartner", autoCompleteValue: "组织优选供应商 A",
    cascaderKey: "operatingRegion", cascaderPath: ["华东", "上海"],
    checkboxKey: "requiredCertifications", checkboxOption: "质量管理",
    dateKey: "agreementExpiry", datePreset: "二季度初",
    inputKey: "organizationReference", inputValue: "ORG-2026-001",
    numberKey: "annualCapacity", numberValue: "5000000",
    mentionsKey: "relationshipManagers", mentionsValue: "@procurement-manager",
    radioKey: "cooperationModel", radioOption: "直接合作",
    rateKey: "minimumQualityRating", rateValue: 4,
    selectKey: "primaryCategory", selectOption: "生产物料",
    timeKey: "serviceStartTime", timePreset: "上午",
    transferKey: "servicePortfolio", transferOption: "安装",
    treeKey: "responsibleUnit", treeOption: "华东运营部",
    textareaKey: "organizationNotes", textareaValue: "组织合作档案已核对，交付边界和准入资料完整。"
  });

  await page.getByRole("tab", { name: "专项采购要求" }).click();
  await completeBusinessSection(page, {
    prefix: "scenario-policy",
    autoCompleteKey: "policySupplier", autoCompleteValue: "常规采购货物优选供应商 A",
    cascaderKey: "eligibleRegion", cascaderPath: ["华东", "上海"],
    checkboxKey: "mandatoryCredentials", checkboxOption: "质量管理",
    dateKey: "policyEffectiveDate", datePreset: "二季度初",
    inputKey: "policyReference", inputValue: "POL-ROUTINE-GOODS",
    numberKey: "spendLimit", numberValue: "1000000",
    mentionsKey: "approvalParticipants", mentionsValue: "@procurement-manager",
    radioKey: "sourcingRoute", radioOption: "直接合作",
    rateKey: "riskToleranceRating", rateValue: 4,
    selectKey: "policyCategory", selectOption: "生产物料",
    timeKey: "deliveryCutoff", timePreset: "下午",
    transferKey: "requiredServices", transferOption: "安装",
    treeKey: "approverUnit", treeOption: "华东运营部",
    textareaKey: "specialTerms", textareaValue: "按常规货物采购政策完成询比价、到货验收与质量归档。"
  });

  let releaseStaleValidation!: () => void;
  let markValidationIntercepted!: () => void;
  let markStaleRouteCompleted!: () => void;
  const staleValidationReleased = new Promise<void>((resolve) => { releaseStaleValidation = resolve; });
  const validationIntercepted = new Promise<void>((resolve) => { markValidationIntercepted = resolve; });
  const staleRouteCompleted = new Promise<void>((resolve) => { markStaleRouteCompleted = resolve; });
  await page.route("**/api/procurement-requests/validate", async (route) => {
    const response = await route.fetch();
    markValidationIntercepted();
    await staleValidationReleased;
    await route.fulfill({ response });
    markStaleRouteCompleted();
  }, { times: 1 });
  await page.getByTestId("check-request").click();
  await validationIntercepted;
  await page.getByRole("tab", { name: "采购申请信息" }).click();
  await inputByTestId(page, "purchase-application-requestTitle").fill("第三季度生产线备件采购（已变更）");
  releaseStaleValidation();
  await staleRouteCompleted;
  await expect(page.getByTestId("content-check-ready")).toHaveCount(0);
  await expect(page.getByTestId("submit-request")).toBeDisabled();
  await inputByTestId(page, "purchase-application-requestTitle").fill("第三季度生产线备件采购");

  const validationResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/procurement-requests/validate");
  await page.getByTestId("check-request").click();
  const validation = await validationResponse;
  expect(validation.status()).toBe(200);
  const validationPayload = await validation.json();
  const validationBody = JSON.parse(validation.request().postData() ?? "{}");
  expect(validationBody.selectionContext).toEqual({
    purchaseTypeOptionSetId: "ptset_routine_202607",
    departmentOptionSetId: "deptset_routine_goods_202607",
    policyRequestId: "pol_form_routine_goods_DPT-101_202607"
  });
  const functionTests = JSON.parse(await readFile(
    path.join(repositoryRoot, "validation/private/enterprise-procurement-request-create/function-tests.json"),
    "utf8"
  )) as { tests: Array<{ id: string; input: { request?: unknown } }> };
  const expectedRequest = functionTests.tests.find((vector) => vector.id === "C002-F08-success")?.input.request;
  expect(expectedRequest).toBeDefined();
  expect(validationBody).toEqual(expectedRequest);
  await expect(page.getByTestId("content-check-ready")).toBeVisible();
  await expect(page.getByTestId("submit-request")).toBeEnabled();

  const createResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/procurement-requests" && response.request().method() === "POST");
  await page.getByTestId("submit-request").click();
  await page.getByRole("button", { name: "确认提交" }).click();
  const created = await createResponse;
  expect(created.status()).toBe(201);
  expect(created.request().headers()["x-validation-check-id"]).toBe(validationPayload.checkId);
  expect(JSON.parse(created.request().postData() ?? "{}")).toEqual(validationBody);
  await expect(page.getByTestId("procurement-receipt")).toBeVisible();

  await page.getByTestId("requester-name").fill("测试采购员甲");
  await expect(page.getByTestId("content-check-ready")).toHaveCount(0);
  await expect(page.getByTestId("procurement-receipt")).toHaveCount(0);
  await expect(page.getByTestId("submit-request")).toBeDisabled();

  await selectByTestId(page, "department-code", "采购运营中心");
  await expect(page.getByTestId("project-policy-ready")).toHaveCount(0);
  await expect(page.getByTestId("scenario-policy-fields")).toHaveCount(0);

  await selectByTestId(page, "procurement-scenario", "紧急采购");
  await expect(page.getByTestId("procurement-type").locator(".ant-select-selection-item")).toHaveCount(0);
  await expect(page.getByTestId("project-policy-ready")).toHaveCount(0);
  await expect(page.getByTestId("scenario-policy-fields")).toHaveCount(0);
  await expect(page.getByTestId("content-check-ready")).toHaveCount(0);
  await expect(page.getByTestId("check-request")).toBeDisabled();
  await expect(page.getByTestId("submit-request")).toBeDisabled();

  await expect(page.getByTestId("form-purchase-types-ready")).toBeVisible();
  await page.getByTestId("procurement-type").locator(".ant-select-selector").click();
  await expect(page.locator(".ant-select-dropdown:visible").getByText("框架协议采购", { exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");

  await selectByTestId(page, "procurement-type", "货物采购");
  await expect(page.getByTestId("form-departments-ready")).toBeVisible();
  await selectByTestId(page, "department-code", "应急采购组");
  await page.getByTestId("match-project-policy").click();
  await expect(page.getByTestId("project-policy-ready")).toBeVisible();
  await expect(page.getByTestId("check-request")).toBeEnabled();
  await expect(page.getByTestId("submit-request")).toBeDisabled();
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement-requests")).toHaveLength(1);
});
