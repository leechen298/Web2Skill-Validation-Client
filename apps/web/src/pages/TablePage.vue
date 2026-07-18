<script setup lang="ts">
import dayjs from "dayjs";
import { computed, onMounted, reactive, ref, watch } from "vue";
import BusinessControls from "../components/BusinessControls.vue";
import { scenarioOptions, serviceProvinceOptions } from "../config.js";
import type { BusinessControlMetadata, SelectOption } from "../contracts.js";

interface SupplierSummary {
  id: string;
  code: string;
  name: string;
  category: string;
  region: string;
  serviceCity: string;
  scenario: "routine" | "urgent" | "innovation";
  purchaseType: "goods" | "services" | "framework";
  status: "ACTIVE" | "REVIEW" | "SUSPENDED";
  riskLevel: "LOW" | "MEDIUM" | "HIGH";
  registeredAt: string;
  leadTimeDays: number;
  qualityScore: number;
  annualCapacity: number;
  supportsUrgent: boolean;
}

interface SupplierDetail extends SupplierSummary {
  address: string;
  contactName: string;
  contactPhone: string;
  certifications: string[];
  serviceTags: string[];
  cooperationMode: string;
  ownerUnit: string;
  summary: string;
}

const filtersExpanded = ref(false);
const activeFilterGroup = ref("organization");
const contextLoading = ref(true);
const policyLoading = ref(false);
const policyReady = ref(false);
const tableLoading = ref(false);
const contextError = ref("");
const policyError = ref("");
const tableError = ref("");
const keyword = ref("");
const scenario = ref<string>();
const purchaseType = ref<string>();
const purchaseTypeOptions = ref<SelectOption[]>([]);
const purchaseTypeLoading = ref(false);
const purchaseTypeError = ref("");
const purchaseTypeOptionSetId = ref("");
const serviceProvince = ref<string>();
const serviceCity = ref<string>();
const serviceCityOptions = ref<Array<{ label: string; value: string }>>([]);
const serviceCityOptionSetId = ref("");
const serviceCityLoading = ref(false);
const serviceCityError = ref("");
const profileControls = ref<BusinessControlMetadata[]>([]);
const policyControls = ref<BusinessControlMetadata[]>([]);
const profileValues = reactive<Record<string, any>>({});
const policyValues = reactive<Record<string, any>>({});
const policyRequestId = ref("");
const rows = ref<SupplierSummary[]>([]);
const total = ref(0);
const page = ref(1);
const pageSize = ref(10);
const sortBy = ref("registeredAt");
const sortOrder = ref("descend");
const details = reactive<Record<string, SupplierDetail>>({});
const detailLoading = reactive<Record<string, boolean>>({});
let serviceCityRequestVersion = 0;
let purchaseTypeRequestVersion = 0;
let policyRequestVersion = 0;

const scenarioNames = {
  routine: "常规采购",
  urgent: "紧急采购",
  innovation: "创新项目采购"
} as const;

const purchaseTypeNames = {
  goods: "货物采购",
  services: "服务采购",
  framework: "框架协议采购"
} as const;

const columns = [
  { title: "供应商编码", dataIndex: "code", key: "code", width: 130 },
  { title: "供应商名称", dataIndex: "name", key: "name", width: 210 },
  { title: "主营品类", dataIndex: "category", key: "category", width: 150 },
  { title: "服务区域", dataIndex: "region", key: "region", width: 110 },
  { title: "服务城市", dataIndex: "serviceCity", key: "serviceCity", width: 120 },
  { title: "适用场景", dataIndex: "scenario", key: "scenario", width: 130 },
  { title: "采购类型", dataIndex: "purchaseType", key: "purchaseType", width: 130 },
  { title: "合作状态", dataIndex: "status", key: "status", width: 110 },
  { title: "风险等级", dataIndex: "riskLevel", key: "riskLevel", width: 100 },
  { title: "质量评分", dataIndex: "qualityScore", key: "qualityScore", sorter: true, width: 110 },
  { title: "年供应能力", dataIndex: "annualCapacity", key: "annualCapacity", sorter: true, width: 140 },
  { title: "交付周期", dataIndex: "leadTimeDays", key: "leadTimeDays", sorter: true, width: 110 },
  { title: "准入日期", dataIndex: "registeredAt", key: "registeredAt", sorter: true, width: 120 }
];

const resultSummary = computed(() => `共找到 ${total.value} 家供应商，第 ${page.value} 页`);
const linkageStep = computed(() => {
  if (!scenario.value) return 0;
  if (!purchaseType.value || !purchaseTypeOptionSetId.value) return 1;
  if (!policyReady.value || !policyRequestId.value) return 2;
  return 3;
});
const supplierChainReady = computed(() => {
  const procurementReady = !scenario.value || Boolean(
    purchaseType.value && purchaseTypeOptionSetId.value && policyReady.value && policyRequestId.value
  );
  const locationReady = !serviceProvince.value || Boolean(serviceCity.value && serviceCityOptionSetId.value);
  return procurementReady && locationReady;
});

async function readJson(response: Response): Promise<any> {
  const payload = await response.json();
  if (!response.ok) throw new Error(payload?.error?.code ?? "REQUEST_FAILED");
  return payload;
}

function replaceFilterValues(target: Record<string, any>, controls: BusinessControlMetadata[]) {
  for (const key of Object.keys(target)) delete target[key];
  for (const control of controls) {
    target[control.fieldKey] = ["Checkbox", "Transfer", "Upload"].includes(control.family) ? [] : undefined;
  }
}

function invalidatePolicy() {
  policyRequestVersion += 1;
  policyLoading.value = false;
  policyReady.value = false;
  policyError.value = "";
  policyControls.value = [];
  policyRequestId.value = "";
  for (const key of Object.keys(policyValues)) delete policyValues[key];
}

watch(scenario, async (selectedScenario) => {
  const requestVersion = ++purchaseTypeRequestVersion;
  purchaseType.value = undefined;
  purchaseTypeOptions.value = [];
  purchaseTypeOptionSetId.value = "";
  purchaseTypeError.value = "";
  invalidatePolicy();
  if (!selectedScenario) {
    purchaseTypeLoading.value = false;
    return;
  }
  purchaseTypeLoading.value = true;
  try {
    const query = new URLSearchParams({ scenario: selectedScenario });
    const response = await fetch(`/api/procurement/options/purchase-types?${query.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    if (requestVersion !== purchaseTypeRequestVersion) return;
    purchaseTypeOptions.value = payload.options ?? [];
    purchaseTypeOptionSetId.value = payload.optionSetId ?? "";
  } catch (error) {
    if (requestVersion !== purchaseTypeRequestVersion) return;
    purchaseTypeError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    if (requestVersion === purchaseTypeRequestVersion) purchaseTypeLoading.value = false;
  }
});

watch(purchaseType, invalidatePolicy);

watch(serviceProvince, async (province) => {
  const requestVersion = ++serviceCityRequestVersion;
  serviceCity.value = undefined;
  serviceCityOptions.value = [];
  serviceCityOptionSetId.value = "";
  serviceCityError.value = "";
  if (!province) {
    serviceCityLoading.value = false;
    return;
  }
  serviceCityLoading.value = true;
  try {
    const query = new URLSearchParams({ province });
    const response = await fetch(`/api/service-locations/cities?${query.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    if (requestVersion !== serviceCityRequestVersion) return;
    serviceCityOptions.value = payload.cities ?? [];
    serviceCityOptionSetId.value = payload.optionSetId ?? "";
  } catch (error) {
    if (requestVersion !== serviceCityRequestVersion) return;
    serviceCityError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    if (requestVersion === serviceCityRequestVersion) serviceCityLoading.value = false;
  }
});

async function loadProfile() {
  contextLoading.value = true;
  contextError.value = "";
  try {
    const response = await fetch("/api/workbench/context?view=table", { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    profileControls.value = payload.profile ?? [];
    replaceFilterValues(profileValues, profileControls.value);
  } catch (error) {
    contextError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    contextLoading.value = false;
  }
}

async function loadProcurementPolicies() {
  if (!scenario.value || !purchaseType.value || !purchaseTypeOptionSetId.value) {
    policyError.value = "请先选择采购场景和采购类型";
    return;
  }
  policyLoading.value = true;
  policyReady.value = false;
  policyError.value = "";
  const requestVersion = ++policyRequestVersion;
  const requestedScenario = scenario.value;
  const requestedPurchaseType = purchaseType.value;
  const requestedOptionSetId = purchaseTypeOptionSetId.value;
  try {
    const query = new URLSearchParams({
      view: "table",
      scenario: requestedScenario,
      purchaseType: requestedPurchaseType,
      purchaseTypeOptionSetId: requestedOptionSetId
    });
    const response = await fetch(`/api/procurement/policies?${query.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    if (requestVersion !== policyRequestVersion) return;
    policyControls.value = payload.policies ?? [];
    policyRequestId.value = payload.requestId ?? "";
    replaceFilterValues(policyValues, policyControls.value);
    policyReady.value = true;
    filtersExpanded.value = true;
    activeFilterGroup.value = "policy";
  } catch (error) {
    if (requestVersion !== policyRequestVersion) return;
    policyError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    if (requestVersion === policyRequestVersion) policyLoading.value = false;
  }
}

function textValue(...values: unknown[]) {
  return values.find((value) => typeof value === "string" && value.trim()) as string | undefined;
}

function arrayValue(...values: unknown[]) {
  return values.find((value) => Array.isArray(value) && value.length) as string[] | undefined;
}

function dateValue(value: unknown) {
  return value ? dayjs(value as any).format("YYYY-MM-DD") : undefined;
}

function timeValue(value: unknown) {
  return value ? dayjs(value as any).format("HH:mm") : undefined;
}

function colorValue(value: any) {
  if (typeof value === "string") return value;
  return value?.toHexString?.();
}

function uploadToken(value: any) {
  return Array.isArray(value) ? value[0]?.response?.token : undefined;
}

function buildQuery() {
  const policy = policyReady.value ? policyValues : {};
  const params: Record<string, unknown> = {
    keyword: textValue(keyword.value, profileValues.organizationReference, profileValues.organizationNotes, policy.policyReference, policy.specialTerms),
    recommendation: textValue(policy.policySupplier, profileValues.preferredPartner),
    minCapacity: profileValues.annualCapacity,
    spendLimit: policy.spendLimit,
    category: textValue(policy.policyCategory, profileValues.primaryCategory),
    regionPath: arrayValue(policy.eligibleRegion, profileValues.operatingRegion),
    certifications: arrayValue(policy.mandatoryCredentials, profileValues.requiredCertifications),
    cooperationMode: textValue(policy.sourcingRoute, profileValues.cooperationModel),
    registeredTo: dateValue(policy.policyEffectiveDate ?? profileValues.agreementExpiry),
    deliveryTime: timeValue(policy.deliveryCutoff ?? profileValues.serviceStartTime),
    ownerUnit: textValue(policy.approverUnit, profileValues.responsibleUnit),
    serviceTags: arrayValue(policy.requiredServices, profileValues.servicePortfolio),
    stakeholderMention: textValue(policy.approvalParticipants, profileValues.relationshipManagers),
    qualityRating: policy.riskToleranceRating ?? profileValues.minimumQualityRating,
    leadTimeRange: arrayValue(policy.permittedLeadTime, profileValues.leadTimeWindow),
    urgent: policyReady.value ? policy.expediteApproved : profileValues.supportsRush,
    brandColor: colorValue(policy.riskColor ?? profileValues.identityColor),
    attachmentToken: uploadToken(policy.supportingDocuments ?? profileValues.qualificationFiles),
    scenario: scenario.value,
    purchaseType: purchaseType.value,
    serviceProvince: serviceProvince.value,
    serviceCity: serviceCity.value,
    purchaseTypeOptionSetId: purchaseTypeOptionSetId.value || undefined,
    serviceCityOptionSetId: serviceCityOptionSetId.value || undefined,
    policyRequestId: policyRequestId.value || undefined,
    page: page.value,
    pageSize: pageSize.value,
    sortBy: sortBy.value,
    sortOrder: sortOrder.value
  };
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === "" || value === null) continue;
    query.set(key, Array.isArray(value) ? value.join(",") : String(value));
  }
  return query;
}

async function searchSuppliers(resetPage = false) {
  if (!supplierChainReady.value) {
    tableError.value = "请先完成接口联动选项和采购政策匹配";
    return;
  }
  if (resetPage) page.value = 1;
  tableLoading.value = true;
  tableError.value = "";
  try {
    const response = await fetch(`/api/suppliers?${buildQuery().toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    rows.value = payload.items ?? [];
    total.value = payload.total ?? 0;
  } catch (error) {
    tableError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    tableLoading.value = false;
  }
}

async function onTableChange(pagination: any, _filters: any, sorter: any) {
  page.value = pagination.current ?? 1;
  pageSize.value = pagination.pageSize ?? 10;
  if (sorter?.field && ["registeredAt", "qualityScore", "annualCapacity", "leadTimeDays"].includes(sorter.field)) {
    sortBy.value = sorter.field;
    sortOrder.value = sorter.order ?? "descend";
  }
  await searchSuppliers();
}

async function loadDetail(expanded: boolean, record: SupplierSummary) {
  if (!expanded || details[record.id]) return;
  detailLoading[record.id] = true;
  try {
    const response = await fetch(`/api/suppliers/${encodeURIComponent(record.id)}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    details[record.id] = payload.supplier;
  } catch (error) {
    tableError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    detailLoading[record.id] = false;
  }
}

function resetFilters() {
  keyword.value = "";
  scenario.value = undefined;
  purchaseType.value = undefined;
  purchaseTypeOptions.value = [];
  purchaseTypeOptionSetId.value = "";
  purchaseTypeError.value = "";
  serviceProvince.value = undefined;
  serviceCity.value = undefined;
  serviceCityOptions.value = [];
  serviceCityOptionSetId.value = "";
  serviceCityError.value = "";
  invalidatePolicy();
  replaceFilterValues(profileValues, profileControls.value);
  for (const key of Object.keys(policyValues)) delete policyValues[key];
  searchSuppliers(true);
}

function statusColor(status: SupplierSummary["status"]) {
  return ({ ACTIVE: "green", REVIEW: "orange", SUSPENDED: "red" } as const)[status];
}

function requiredDetail(id: string): SupplierDetail {
  return details[id] as SupplierDetail;
}

function scenarioLabel(value: SupplierSummary["scenario"]) {
  return scenarioNames[value];
}

function purchaseTypeLabel(value: SupplierSummary["purchaseType"]) {
  return purchaseTypeNames[value];
}

onMounted(async () => {
  await loadProfile();
  await searchSuppliers();
});
</script>

<template>
  <a-card class="page-card" :bordered="false">
    <div class="page-heading">
      <div><a-tag color="cyan">供应资源</a-tag><h1>供应商目录检索</h1><p>按准入资质、交付能力和采购政策筛选可合作供应商。</p></div>
      <div class="heading-stat"><span>当前可见</span><strong>{{ total }}</strong><span>家供应商</span></div>
    </div>

    <section class="business-section search-panel" aria-labelledby="supplier-search-title">
      <div class="section-heading">
        <div><h2 id="supplier-search-title">供应商筛选</h2><p>先匹配当前采购政策，再组合使用组织档案与专项条件。</p></div>
        <span v-if="!contextLoading && !contextError" class="inline-success" data-testid="supplier-profile-ready" role="status">供应资源档案已就绪</span>
      </div>
      <a-form layout="vertical">
        <div class="quick-filter-grid">
          <a-form-item label="供应商关键词"><a-input-search v-model:value="keyword" aria-label="供应商关键词" data-testid="supplier-keyword" placeholder="名称、编码或业务说明" enter-button="查询" @search="searchSuppliers(true)" /></a-form-item>
          <a-form-item label="采购场景"><a-select v-model:value="scenario" :options="scenarioOptions" aria-label="采购场景" data-testid="supplier-procurement-scenario" placeholder="选择采购场景" /></a-form-item>
          <a-form-item label="采购类型"><a-select v-model:value="purchaseType" :options="purchaseTypeOptions" :disabled="!scenario || purchaseTypeLoading" :loading="purchaseTypeLoading" aria-label="采购类型" data-testid="supplier-procurement-type" :placeholder="scenario ? '选择接口返回的采购类型' : '请先选择采购场景'" /></a-form-item>
          <a-form-item label="服务省份"><a-select v-model:value="serviceProvince" :options="serviceProvinceOptions" aria-label="服务省份" data-testid="supplier-service-province" placeholder="选择服务省份" allow-clear /></a-form-item>
          <a-form-item label="服务城市"><a-select v-model:value="serviceCity" :options="serviceCityOptions" :disabled="!serviceProvince || serviceCityLoading" :loading="serviceCityLoading" aria-label="服务城市" data-testid="supplier-service-city" :placeholder="serviceProvince ? '选择服务城市' : '请先选择服务省份'" allow-clear /></a-form-item>
          <a-form-item label="采购政策"><a-button block :loading="policyLoading" :disabled="!purchaseTypeOptionSetId" data-testid="match-supplier-policy" @click="loadProcurementPolicies">匹配专项采购政策</a-button></a-form-item>
        </div>
      </a-form>
      <a-alert
        class="linkage-alert"
        type="info"
        show-icon
        data-testid="supplier-linkage-explainer"
        message="业务联动：选择采购场景后，系统通过接口加载可选采购类型；匹配政策后，因果标识会随最终查询一并提交。"
      />
      <a-steps :current="linkageStep" size="small" class="linkage-steps" data-testid="supplier-linkage-flow">
        <a-step title="选择采购场景 A" />
        <a-step title="接口生成采购类型 B" />
        <a-step title="接口匹配采购政策" />
        <a-step title="执行供应商查询" />
      </a-steps>
      <div class="filter-actions">
        <a-button type="link" data-testid="toggle-supplier-filters" @click="filtersExpanded = !filtersExpanded">{{ filtersExpanded ? '收起业务筛选' : '展开更多筛选' }}</a-button>
        <span v-if="policyReady" class="inline-success" data-testid="supplier-policy-ready" role="status">专项采购政策已就绪</span>
        <span v-if="scenario && !purchaseTypeLoading && purchaseTypeOptions.length" class="inline-success" data-testid="supplier-purchase-types-ready" role="status">采购类型已按场景加载（{{ purchaseTypeOptions.length }}项）</span>
        <span v-if="purchaseTypeError" class="inline-error" data-testid="supplier-purchase-types-error" role="alert">采购类型暂不可用（{{ purchaseTypeError }}）</span>
        <span v-if="serviceProvince && !serviceCityLoading && serviceCityOptions.length" class="inline-success" data-testid="supplier-service-cities-ready" role="status">服务城市已就绪（{{ serviceCityOptions.length }}项）</span>
        <span v-if="serviceCityError" class="inline-error" data-testid="supplier-service-cities-error" role="alert">服务城市暂不可用（{{ serviceCityError }}）</span>
        <span v-if="policyError" class="inline-error" role="alert">{{ policyError }}</span>
      </div>
      <div v-if="filtersExpanded" class="advanced-filters">
        <a-tabs v-model:active-key="activeFilterGroup">
          <a-tab-pane key="organization" tab="组织合作档案" :disabled="contextLoading || Boolean(contextError)">
            <a-spin :spinning="contextLoading"><a-form layout="vertical"><BusinessControls :controls="profileControls" :model="profileValues" id-prefix="supplier-profile" context-label="组织合作档案" /></a-form></a-spin>
          </a-tab-pane>
          <a-tab-pane key="policy" tab="专项采购政策" :disabled="!policyReady">
            <a-form v-if="policyReady" layout="vertical"><BusinessControls :controls="policyControls" :model="policyValues" id-prefix="supplier-policy" context-label="专项采购政策" /></a-form>
          </a-tab-pane>
        </a-tabs>
      </div>
      <div class="section-actions right-actions">
        <a-button data-testid="reset-supplier-filters" @click="resetFilters">重置</a-button>
        <a-button type="primary" :loading="tableLoading" :disabled="!supplierChainReady" data-testid="search-suppliers" @click="searchSuppliers(true)">查询供应商</a-button>
      </div>
    </section>

    <a-alert v-if="contextError" type="error" show-icon :message="`供应资源档案暂不可用（${contextError}）`" />
    <a-alert v-if="tableError" type="error" show-icon :message="`供应商查询失败（${tableError}）`" />

    <section class="business-section table-section" aria-labelledby="supplier-results-title">
      <div class="table-toolbar">
        <div><h2 id="supplier-results-title">供应商列表</h2><span data-testid="supplier-result-summary" role="status">{{ resultSummary }}</span></div>
        <a-tag color="blue">只读目录</a-tag>
      </div>
      <a-table
        row-key="id"
        :columns="columns"
        :data-source="rows"
        :loading="tableLoading"
        :pagination="{ current: page, pageSize, total, showSizeChanger: true, pageSizeOptions: ['5', '10', '20'] }"
        :scroll="{ x: 1280 }"
        data-testid="supplier-table"
        @change="onTableChange"
        @expand="loadDetail"
      >
        <template #bodyCell="{ column, record }">
          <template v-if="column.key === 'status'"><a-tag :color="statusColor(record.status)">{{ record.status }}</a-tag></template>
          <template v-else-if="column.key === 'riskLevel'"><a-badge :status="record.riskLevel === 'LOW' ? 'success' : record.riskLevel === 'MEDIUM' ? 'warning' : 'error'" :text="record.riskLevel" /></template>
          <template v-else-if="column.key === 'scenario'"><a-tag color="cyan">{{ scenarioLabel(record.scenario) }}</a-tag></template>
          <template v-else-if="column.key === 'purchaseType'"><a-tag color="geekblue">{{ purchaseTypeLabel(record.purchaseType) }}</a-tag></template>
          <template v-else-if="column.key === 'qualityScore'"><a-rate :value="record.qualityScore" disabled allow-half /></template>
          <template v-else-if="column.key === 'annualCapacity'">{{ Number(record.annualCapacity).toLocaleString() }} 件/年</template>
          <template v-else-if="column.key === 'leadTimeDays'">{{ record.leadTimeDays }} 天</template>
        </template>
        <template #expandedRowRender="{ record }">
          <a-spin :spinning="Boolean(detailLoading[record.id])">
            <a-descriptions v-if="details[record.id]" :column="3" bordered size="small" :data-testid="`supplier-detail-${record.id}`">
              <a-descriptions-item label="联系人员">{{ requiredDetail(record.id).contactName }}</a-descriptions-item>
              <a-descriptions-item label="联系电话">{{ requiredDetail(record.id).contactPhone }}</a-descriptions-item>
              <a-descriptions-item label="合作模式">{{ requiredDetail(record.id).cooperationMode }}</a-descriptions-item>
              <a-descriptions-item label="归属组织">{{ requiredDetail(record.id).ownerUnit }}</a-descriptions-item>
              <a-descriptions-item label="企业地址" :span="2">{{ requiredDetail(record.id).address }}</a-descriptions-item>
              <a-descriptions-item label="准入资质" :span="3"><a-space wrap><a-tag v-for="item in requiredDetail(record.id).certifications" :key="item">{{ item }}</a-tag></a-space></a-descriptions-item>
              <a-descriptions-item label="服务范围" :span="3"><a-space wrap><a-tag v-for="item in requiredDetail(record.id).serviceTags" :key="item" color="blue">{{ item }}</a-tag></a-space></a-descriptions-item>
              <a-descriptions-item label="合作摘要" :span="3">{{ requiredDetail(record.id).summary }}</a-descriptions-item>
            </a-descriptions>
          </a-spin>
        </template>
      </a-table>
    </section>
  </a-card>
</template>
