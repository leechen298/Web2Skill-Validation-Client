<script setup lang="ts">
import { message } from "ant-design-vue";
import dayjs from "dayjs";
import { computed, onMounted, reactive, ref, watch } from "vue";
import BusinessControls from "../components/BusinessControls.vue";
import { scenarioOptions } from "../config.js";
import type { BusinessControlMetadata, SelectOption } from "../contracts.js";
import { baseApplicationControls, createBusinessValues } from "../base-application.js";

const activeSection = ref("base");
const contextLoading = ref(true);
const policyLoading = ref(false);
const policyReady = ref(false);
const checking = ref(false);
const submitting = ref(false);
const contextError = ref("");
const policyError = ref("");
const checkReceipt = ref("");
const submitReceipt = ref("");
const scenario = ref<string>();
const purchaseType = ref<string>();
const purchaseTypeOptions = ref<SelectOption[]>([]);
const purchaseTypeLoading = ref(false);
const purchaseTypeError = ref("");
const purchaseTypeOptionSetId = ref("");
const departmentOptions = ref<SelectOption[]>([]);
const departmentLoading = ref(false);
const departmentError = ref("");
const departmentOptionSetId = ref("");
const policyRequestId = ref("");
const applicant = reactive({ requesterName: "", departmentCode: "" });

const organizationControls = ref<BusinessControlMetadata[]>([]);
const scenarioControls = ref<BusinessControlMetadata[]>([]);
const baseValues = reactive<Record<string, any>>(createBusinessValues(baseApplicationControls));
const organizationValues = reactive<Record<string, any>>({});
const scenarioValues = reactive<Record<string, any>>({});
let formStateVersion = 0;
let requestPayloadVersion = 0;
let policyAbortController: AbortController | undefined;
let purchaseTypeRequestVersion = 0;
let departmentRequestVersion = 0;

const linkageStep = computed(() => {
  if (!scenario.value) return 0;
  if (!purchaseType.value || !purchaseTypeOptionSetId.value) return 1;
  if (!applicant.departmentCode || !departmentOptionSetId.value) return 2;
  if (!policyReady.value || !policyRequestId.value) return 3;
  if (!checkReceipt.value) return 4;
  return submitReceipt.value ? 5 : 4;
});

interface ApiPayload {
  profile?: BusinessControlMetadata[];
  policies?: BusinessControlMetadata[];
  error?: { code?: string };
  checkId?: string;
  receiptId?: string;
  requestId?: string;
  optionSetId?: string;
  options?: SelectOption[];
}

async function readJson(response: Response): Promise<ApiPayload> {
  const payload = await response.json() as ApiPayload;
  if (!response.ok) throw new Error(payload.error?.code ?? "REQUEST_FAILED");
  return payload;
}

function replaceBusinessValues(target: Record<string, any>, controls: BusinessControlMetadata[]) {
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, createBusinessValues(controls));
}

function invalidateScenarioPolicy() {
  formStateVersion += 1;
  requestPayloadVersion += 1;
  policyAbortController?.abort();
  policyAbortController = undefined;
  policyLoading.value = false;
  policyReady.value = false;
  policyError.value = "";
  scenarioControls.value = [];
  policyRequestId.value = "";
  replaceBusinessValues(scenarioValues, []);
  checkReceipt.value = "";
  submitReceipt.value = "";
  if (activeSection.value === "scenario") activeSection.value = "base";
}

function invalidateRequestReceipts() {
  requestPayloadVersion += 1;
  checkReceipt.value = "";
  submitReceipt.value = "";
}

watch(scenario, async (selectedScenario) => {
  invalidateScenarioPolicy();
  const requestVersion = ++purchaseTypeRequestVersion;
  purchaseType.value = undefined;
  purchaseTypeOptions.value = [];
  purchaseTypeOptionSetId.value = "";
  purchaseTypeError.value = "";
  applicant.departmentCode = "";
  departmentOptions.value = [];
  departmentOptionSetId.value = "";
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

watch(purchaseType, async (selectedPurchaseType) => {
  invalidateScenarioPolicy();
  const requestVersion = ++departmentRequestVersion;
  applicant.departmentCode = "";
  departmentOptions.value = [];
  departmentOptionSetId.value = "";
  departmentError.value = "";
  if (!scenario.value || !selectedPurchaseType || !purchaseTypeOptionSetId.value) {
    departmentLoading.value = false;
    return;
  }
  departmentLoading.value = true;
  try {
    const query = new URLSearchParams({
      scenario: scenario.value,
      purchaseType: selectedPurchaseType,
      purchaseTypeOptionSetId: purchaseTypeOptionSetId.value
    });
    const response = await fetch(`/api/procurement/options/departments?${query.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    if (requestVersion !== departmentRequestVersion) return;
    departmentOptions.value = payload.options ?? [];
    departmentOptionSetId.value = payload.optionSetId ?? "";
  } catch (error) {
    if (requestVersion !== departmentRequestVersion) return;
    departmentError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    if (requestVersion === departmentRequestVersion) departmentLoading.value = false;
  }
});

watch(() => applicant.departmentCode, invalidateScenarioPolicy);
watch(() => applicant.requesterName, invalidateRequestReceipts);
watch([baseValues, organizationValues, scenarioValues], invalidateRequestReceipts, { deep: true });

async function loadOrganizationProfile() {
  contextLoading.value = true;
  contextError.value = "";
  try {
    const response = await fetch("/api/workbench/context?view=form", { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    organizationControls.value = payload.profile ?? [];
    replaceBusinessValues(organizationValues, organizationControls.value);
  } catch (error) {
    contextError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    contextLoading.value = false;
  }
}

async function loadScenarioRequirements() {
  if (!scenario.value || !purchaseType.value || !purchaseTypeOptionSetId.value || !applicant.departmentCode || !departmentOptionSetId.value) {
    message.warning("请先完成采购场景、采购类型和申请部门的联动选择");
    return;
  }
  invalidateScenarioPolicy();
  policyLoading.value = true;
  const requestVersion = formStateVersion;
  const requestedScenario = scenario.value;
  const requestedPurchaseType = purchaseType.value;
  const requestedDepartmentCode = applicant.departmentCode;
  const abortController = new AbortController();
  policyAbortController = abortController;
  try {
    const query = new URLSearchParams({
      view: "form",
      scenario: requestedScenario,
      purchaseType: requestedPurchaseType,
      purchaseTypeOptionSetId: purchaseTypeOptionSetId.value,
      departmentCode: applicant.departmentCode,
      departmentOptionSetId: departmentOptionSetId.value
    });
    const response = await fetch(`/api/procurement/policies?${query.toString()}`, {
      headers: { Accept: "application/json" },
      signal: abortController.signal
    });
    const payload = await readJson(response);
    if (
      requestVersion !== formStateVersion
      || scenario.value !== requestedScenario
      || purchaseType.value !== requestedPurchaseType
      || applicant.departmentCode !== requestedDepartmentCode
    ) return;
    scenarioControls.value = payload.policies ?? [];
    policyRequestId.value = payload.requestId ?? "";
    replaceBusinessValues(scenarioValues, scenarioControls.value);
    policyReady.value = true;
    activeSection.value = "scenario";
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return;
    if (requestVersion !== formStateVersion) return;
    policyError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    if (policyAbortController === abortController) {
      policyAbortController = undefined;
      policyLoading.value = false;
    }
  }
}

function normalizeColor(value: any): string {
  if (typeof value === "string") return value.toLowerCase();
  return (value?.toHexString?.() ?? "#1677ff").toLowerCase();
}

function normalizeSection(controls: BusinessControlMetadata[], values: Record<string, any>) {
  return Object.fromEntries(controls.map((control) => {
    const value = values[control.fieldKey];
    if (control.family === "DatePicker") return [control.fieldKey, value ? dayjs(value).format("YYYY-MM-DD") : ""];
    if (control.family === "TimePicker") return [control.fieldKey, value ? dayjs(value).format("HH:mm") : ""];
    if (control.family === "ColorPicker") return [control.fieldKey, normalizeColor(value)];
    if (control.family === "Upload") return [control.fieldKey, (value ?? []).map((file: any) => file?.response?.token).filter(Boolean)];
    return [control.fieldKey, value];
  }));
}

function requestPayload() {
  return {
    scenario: scenario.value,
    purchaseType: purchaseType.value,
    requestTitle: baseValues.requestTitle,
    requesterName: applicant.requesterName,
    departmentCode: applicant.departmentCode,
    estimatedAmount: baseValues.estimatedAmount,
    selectionContext: {
      purchaseTypeOptionSetId: purchaseTypeOptionSetId.value,
      departmentOptionSetId: departmentOptionSetId.value,
      policyRequestId: policyRequestId.value
    },
    sections: {
      baseApplication: normalizeSection(baseApplicationControls, baseValues),
      organizationProfile: normalizeSection(organizationControls.value, organizationValues),
      scenarioRequirements: normalizeSection(scenarioControls.value, scenarioValues)
    }
  };
}

async function postRequest(path: string, validationCheckId?: string, payload = requestPayload()) {
  const response = await fetch(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      ...(validationCheckId ? { "X-Validation-Check-Id": validationCheckId } : {})
    },
    body: JSON.stringify(payload)
  });
  return readJson(response);
}

async function checkRequest() {
  const requestVersion = requestPayloadVersion;
  const payload = requestPayload();
  const payloadFingerprint = JSON.stringify(payload);
  checking.value = true;
  checkReceipt.value = "";
  try {
    const responsePayload = await postRequest("/api/procurement-requests/validate", undefined, payload);
    if (
      requestVersion !== requestPayloadVersion
      || payloadFingerprint !== JSON.stringify(requestPayload())
      || !policyReady.value
    ) return;
    checkReceipt.value = responsePayload.checkId ?? "READY";
    message.success("申请内容检查通过");
  } catch (error) {
    if (requestVersion !== requestPayloadVersion) return;
    message.error(`申请内容需要补充（${error instanceof Error ? error.message : "REQUEST_FAILED"}）`);
  } finally {
    checking.value = false;
  }
}

async function submitRequest() {
  const requestVersion = requestPayloadVersion;
  const payload = requestPayload();
  const payloadFingerprint = JSON.stringify(payload);
  submitting.value = true;
  submitReceipt.value = "";
  try {
    const responsePayload = await postRequest("/api/procurement-requests", checkReceipt.value, payload);
    if (
      requestVersion !== requestPayloadVersion
      || payloadFingerprint !== JSON.stringify(requestPayload())
      || !policyReady.value
      || !checkReceipt.value
    ) return;
    submitReceipt.value = responsePayload.receiptId ?? "CREATED";
    message.success("采购申请已提交");
  } catch (error) {
    if (requestVersion !== requestPayloadVersion) return;
    message.error(`提交失败（${error instanceof Error ? error.message : "REQUEST_FAILED"}）`);
  } finally {
    submitting.value = false;
  }
}

onMounted(loadOrganizationProfile);
</script>

<template>
  <a-card class="page-card" :bordered="false">
    <div class="page-heading">
      <div>
        <a-tag color="blue">采购协同</a-tag>
        <h1>采购申请与供应商准入</h1>
        <p>登记采购需求、选择适用政策，并发起供应商准入与履约协同。</p>
      </div>
      <a-steps :current="linkageStep" size="small" class="heading-steps" data-testid="form-linkage-flow">
        <a-step title="选择场景 A" />
        <a-step title="接口生成类型 B" />
        <a-step title="接口生成部门 C" />
        <a-step title="匹配采购政策" />
        <a-step title="校验申请" />
        <a-step title="提交审批" />
      </a-steps>
    </div>

    <a-alert v-if="contextError" type="error" show-icon :message="`企业采购目录暂不可用（${contextError}）`" />

    <section class="business-section" aria-labelledby="request-overview-title">
      <div class="section-heading">
        <div><h2 id="request-overview-title">申请概况</h2><p>用于确定审批路径、预算归属和专项采购政策。</p></div>
      </div>
      <a-form layout="vertical">
        <div class="overview-grid">
          <a-form-item label="申请人" required><a-input v-model:value="applicant.requesterName" aria-label="申请人" data-testid="requester-name" placeholder="输入申请人姓名" /></a-form-item>
          <a-form-item label="申请部门" required><a-select v-model:value="applicant.departmentCode" :options="departmentOptions" :disabled="!purchaseType || departmentLoading" :loading="departmentLoading" aria-label="申请部门" data-testid="department-code" :placeholder="purchaseType ? '选择接口返回的申请部门' : '请先选择采购类型'" /></a-form-item>
          <a-form-item label="采购场景" required><a-select v-model:value="scenario" :options="scenarioOptions" aria-label="采购场景" data-testid="procurement-scenario" placeholder="选择采购场景" /></a-form-item>
          <a-form-item label="采购类型" required><a-select v-model:value="purchaseType" :options="purchaseTypeOptions" :disabled="!scenario || purchaseTypeLoading" :loading="purchaseTypeLoading" aria-label="采购类型" data-testid="procurement-type" placeholder="选择接口返回的采购类型" /></a-form-item>
        </div>
      </a-form>
      <a-alert
        class="linkage-alert"
        type="info"
        show-icon
        data-testid="form-linkage-explainer"
        message="业务联动：采购场景决定接口返回的采购类型，采购类型再决定接口返回的申请部门；后续政策、校验和提交都绑定前一步结果。"
      />
      <div class="policy-action">
        <a-button type="primary" :loading="policyLoading" :disabled="!departmentOptionSetId || !applicant.departmentCode" data-testid="match-project-policy" aria-label="匹配专项采购政策" @click="loadScenarioRequirements">匹配专项采购政策</a-button>
        <span v-if="scenario && !purchaseTypeLoading && purchaseTypeOptions.length" class="inline-success" data-testid="form-purchase-types-ready" role="status">采购类型已按场景加载（{{ purchaseTypeOptions.length }}项）</span>
        <span v-if="purchaseType && !departmentLoading && departmentOptions.length" class="inline-success" data-testid="form-departments-ready" role="status">申请部门已按采购类型加载（{{ departmentOptions.length }}项）</span>
        <span v-if="purchaseTypeError" class="inline-error" role="alert">采购类型暂不可用（{{ purchaseTypeError }}）</span>
        <span v-if="departmentError" class="inline-error" role="alert">申请部门暂不可用（{{ departmentError }}）</span>
        <span v-if="policyReady" class="inline-success" data-testid="project-policy-ready" role="status">专项采购政策已就绪</span>
        <span v-if="policyError" class="inline-error" role="alert">政策匹配失败（{{ policyError }}）</span>
      </div>
    </section>

    <section class="business-section" aria-labelledby="request-details-title">
      <div class="section-heading">
        <div><h2 id="request-details-title">采购与准入信息</h2><p>分别登记申请信息、组织合作档案和当前场景的专项要求。</p></div>
        <span v-if="!contextLoading && !contextError" class="inline-success" data-testid="organization-profile-ready" role="status">组织合作档案已就绪</span>
      </div>
      <a-tabs v-model:active-key="activeSection">
        <a-tab-pane key="base" tab="采购申请信息">
          <a-form layout="vertical"><BusinessControls :controls="baseApplicationControls" :model="baseValues" id-prefix="purchase-application" context-label="采购申请信息" /></a-form>
        </a-tab-pane>
        <a-tab-pane key="organization" tab="组织合作档案" :disabled="contextLoading || Boolean(contextError)">
          <a-spin :spinning="contextLoading" tip="正在读取组织合作档案">
            <a-form layout="vertical"><BusinessControls :controls="organizationControls" :model="organizationValues" id-prefix="organization-profile" context-label="组织合作档案" /></a-form>
          </a-spin>
        </a-tab-pane>
        <a-tab-pane key="scenario" tab="专项采购要求" :disabled="!policyReady">
          <a-form v-if="policyReady" layout="vertical"><BusinessControls :controls="scenarioControls" :model="scenarioValues" id-prefix="scenario-policy" context-label="专项采购要求" /></a-form>
        </a-tab-pane>
      </a-tabs>
    </section>

    <div class="form-footer">
      <div class="footer-status">
        <span v-if="checkReceipt" class="inline-success" data-testid="content-check-ready" role="status">申请内容检查通过：{{ checkReceipt }}</span>
        <span v-if="submitReceipt" class="receipt" data-testid="procurement-receipt" role="status">申请回执：{{ submitReceipt }}</span>
      </div>
      <a-space>
        <a-button :loading="checking" :disabled="!policyReady || contextLoading" data-testid="check-request" @click="checkRequest">检查申请内容</a-button>
        <a-popconfirm title="确认提交采购申请？提交后将创建一条本地采购记录。" ok-text="确认提交" cancel-text="继续编辑" @confirm="submitRequest">
          <a-button type="primary" :loading="submitting" :disabled="!policyReady || !checkReceipt" data-testid="submit-request">提交采购申请</a-button>
        </a-popconfirm>
      </a-space>
    </div>
  </a-card>
</template>
