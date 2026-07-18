<script setup lang="ts">
import { message } from "ant-design-vue";
import dayjs from "dayjs";
import { onMounted, reactive, ref } from "vue";
import BusinessControls from "../components/BusinessControls.vue";
import { purchaseTypes, scenarioOptions } from "../config.js";
import type { BusinessControlMetadata } from "../contracts.js";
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
const applicant = reactive({ requesterName: "", departmentCode: "" });

const organizationControls = ref<BusinessControlMetadata[]>([]);
const scenarioControls = ref<BusinessControlMetadata[]>([]);
const baseValues = reactive<Record<string, any>>(createBusinessValues(baseApplicationControls));
const organizationValues = reactive<Record<string, any>>({});
const scenarioValues = reactive<Record<string, any>>({});

interface ApiPayload {
  profile?: BusinessControlMetadata[];
  policies?: BusinessControlMetadata[];
  error?: { code?: string };
  checkId?: string;
  receiptId?: string;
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
  if (!scenario.value || !purchaseType.value) {
    message.warning("请先选择采购场景和采购类型");
    return;
  }
  policyLoading.value = true;
  policyReady.value = false;
  policyError.value = "";
  checkReceipt.value = "";
  try {
    const query = new URLSearchParams({ scenario: scenario.value, purchaseType: purchaseType.value });
    const response = await fetch(`/api/procurement/policies?${query.toString()}`, { headers: { Accept: "application/json" } });
    const payload = await readJson(response);
    scenarioControls.value = payload.policies ?? [];
    replaceBusinessValues(scenarioValues, scenarioControls.value);
    policyReady.value = true;
    activeSection.value = "scenario";
  } catch (error) {
    policyError.value = error instanceof Error ? error.message : "REQUEST_FAILED";
  } finally {
    policyLoading.value = false;
  }
}

function normalizeColor(value: any): string {
  if (typeof value === "string") return value;
  return value?.toHexString?.() ?? "#1677ff";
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
    sections: {
      baseApplication: normalizeSection(baseApplicationControls, baseValues),
      organizationProfile: normalizeSection(organizationControls.value, organizationValues),
      scenarioRequirements: normalizeSection(scenarioControls.value, scenarioValues)
    }
  };
}

async function postRequest(path: string) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(requestPayload())
  });
  return readJson(response);
}

async function checkRequest() {
  checking.value = true;
  checkReceipt.value = "";
  try {
    const payload = await postRequest("/api/procurement-requests/validate");
    checkReceipt.value = payload.checkId ?? "READY";
    message.success("申请内容检查通过");
  } catch (error) {
    message.error(`申请内容需要补充（${error instanceof Error ? error.message : "REQUEST_FAILED"}）`);
  } finally {
    checking.value = false;
  }
}

async function submitRequest() {
  submitting.value = true;
  submitReceipt.value = "";
  try {
    const payload = await postRequest("/api/procurement-requests");
    submitReceipt.value = payload.receiptId ?? "CREATED";
    message.success("采购申请已提交");
  } catch (error) {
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
      <a-steps :current="policyReady ? 1 : 0" size="small" class="heading-steps">
        <a-step title="填写申请" /><a-step title="匹配采购政策" /><a-step title="提交审批" />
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
          <a-form-item label="部门编码" required><a-input v-model:value="applicant.departmentCode" aria-label="部门编码" data-testid="department-code" placeholder="例如：DPT-101" /></a-form-item>
          <a-form-item label="采购场景" required><a-select v-model:value="scenario" :options="scenarioOptions" aria-label="采购场景" data-testid="procurement-scenario" placeholder="选择采购场景" /></a-form-item>
          <a-form-item label="采购类型" required><a-select v-model:value="purchaseType" :options="purchaseTypes" aria-label="采购类型" data-testid="procurement-type" placeholder="选择采购类型" /></a-form-item>
        </div>
      </a-form>
      <div class="policy-action">
        <a-button type="primary" :loading="policyLoading" data-testid="match-project-policy" aria-label="匹配专项采购政策" @click="loadScenarioRequirements">匹配专项采购政策</a-button>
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
