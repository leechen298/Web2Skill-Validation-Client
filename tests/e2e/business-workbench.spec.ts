import { expect, test, type Page } from "@playwright/test";

async function selectByTestId(page: Page, testId: string, option: string) {
  await page.getByTestId(testId).locator(".ant-select-selector").click();
  await page.locator(".ant-select-dropdown:visible").getByText(option, { exact: true }).click();
}

test("supplier directory loads initialization data before user-triggered policy data", async ({ page }) => {
  const requests: string[] = [];
  page.on("request", (request) => requests.push(request.url()));

  await page.goto("/table");
  await expect(page.getByRole("heading", { name: "供应商目录" })).toBeVisible();
  await expect(page.getByTestId("supplier-profile-ready")).toBeVisible();
  await expect(page.getByTestId("supplier-result-summary")).toContainText("共找到 48 家供应商");
  await expect(page.getByTestId("supplier-procurement-type").locator("input")).toBeDisabled();
  await expect(page.getByTestId("supplier-service-city").locator("input")).toBeDisabled();
  expect(requests.filter((url) => new URL(url).pathname === "/api/workbench/context")).toHaveLength(1);
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(0);
  expect(requests.filter((url) => new URL(url).pathname === "/api/service-locations/cities")).toHaveLength(0);

  await page.getByTestId("match-supplier-policy").click();
  await expect(page.getByRole("alert")).toContainText("请先选择采购场景和采购类型");

  await selectByTestId(page, "supplier-procurement-scenario", "常规采购");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByTestId("supplier-procurement-type").locator("input")).toBeEnabled();
  await selectByTestId(page, "supplier-procurement-type", "货物采购");
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(0);

  const policyResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/procurement/policies" && url.searchParams.get("scenario") === "routine" && url.searchParams.get("purchaseType") === "goods";
  });
  await page.getByTestId("match-supplier-policy").click();
  await policyResponse;
  await expect(page.getByTestId("supplier-policy-ready")).toBeVisible();
  expect(requests.filter((url) => new URL(url).pathname === "/api/procurement/policies")).toHaveLength(1);

  const cityResponse = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/service-locations/cities" && url.searchParams.get("province") === "shanghai";
  });
  await selectByTestId(page, "supplier-service-province", "上海");
  expect((await cityResponse).status()).toBe(200);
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
  await expect(page.getByTestId("supplier-result-summary")).toContainText("共找到 2 家供应商");
  const resultRows = page.getByTestId("supplier-table").locator("tbody tr.ant-table-row");
  await expect(resultRows).toHaveCount(2);
  for (const row of await resultRows.all()) {
    await expect(row).toContainText("浦东新区");
    await expect(row).toContainText("常规采购");
    await expect(row).toContainText("货物采购");
  }

  await page.getByRole("button", { name: "Expand row" }).first().click();
  await expect(page.locator('[data-testid^="supplier-detail-"]')).toBeVisible();
});

test("local purchase-type linkage and asynchronous city linkage clear stale selections", async ({ page }) => {
  const cityRequests: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/service-locations/cities") cityRequests.push(request.url());
  });

  await page.goto("/table");
  await expect(page.getByTestId("supplier-profile-ready")).toBeVisible();
  await selectByTestId(page, "supplier-procurement-scenario", "常规采购");
  await selectByTestId(page, "supplier-procurement-type", "框架协议采购");
  await page.getByTestId("match-supplier-policy").click();
  await expect(page.getByTestId("supplier-policy-ready")).toBeVisible();

  await selectByTestId(page, "supplier-procurement-scenario", "紧急采购");
  await expect(page.getByTestId("supplier-procurement-type").locator(".ant-select-selection-item")).toHaveCount(0);
  await expect(page.getByTestId("supplier-policy-ready")).toHaveCount(0);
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
  page.on("request", (request) => requests.push(new URL(request.url()).pathname));

  await page.goto("/form");
  await expect(page.getByRole("heading", { name: "采购申请与供应商准入" })).toBeVisible();
  await expect(page.getByTestId("organization-profile-ready")).toBeVisible();
  await expect(page.getByTestId("purchase-application-fields").locator(".ant-form-item")).toHaveCount(18);
  for (const fieldKey of localFieldKeys) {
    const field = page.getByTestId(`purchase-application-${fieldKey}-field`);
    await expect(field).toBeAttached();
    expect(await field.locator(".ant-form-item-control *").count()).toBeGreaterThan(0);
  }
  expect(requests.filter((path) => path === "/api/procurement/policies")).toHaveLength(0);

  await page.getByRole("tab", { name: "组织合作档案" }).click();
  await expect(page.getByTestId("organization-profile-fields").locator(".ant-form-item")).toHaveCount(18);

  await selectByTestId(page, "procurement-scenario", "常规采购");
  await selectByTestId(page, "procurement-type", "货物采购");
  await page.getByTestId("match-project-policy").click();
  await expect(page.getByTestId("project-policy-ready")).toBeVisible();
  await expect(page.getByTestId("scenario-policy-fields").locator(".ant-form-item")).toHaveCount(18);
  expect(requests.filter((path) => path === "/api/procurement/policies")).toHaveLength(1);

  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toMatch(/validation|golden|data source|local|initial|conditional/i);
});
