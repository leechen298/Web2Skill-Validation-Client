<script setup lang="ts">
import dayjs from "dayjs";
import type { BusinessControlMetadata } from "../contracts.js";

const props = defineProps<{
  controls: BusinessControlMetadata[];
  model: Record<string, any>;
  idPrefix: string;
  contextLabel: string;
}>();

function optionsFor(control: BusinessControlMetadata) {
  return control.options ?? [];
}

function hierarchyFor(control: BusinessControlMetadata, tree = false): any[] {
  const options = optionsFor(control);
  const roots = options.filter((option) => !option.parentValue);
  const build = (option: typeof options[number]): any => {
    const children = options.filter((candidate) => candidate.parentValue === option.value).map((candidate) => build(candidate));
    return tree
      ? { title: option.label, value: option.value, disabled: option.disabled, children: children.length ? children : undefined }
      : { label: option.label, value: option.value, disabled: option.disabled, children: children.length ? children : undefined };
  };
  return roots.map((root) => build(root));
}

function presetsFor(control: BusinessControlMetadata, time = false) {
  return (control.presets ?? []).map((preset) => ({
    label: preset.label,
    value: time ? dayjs(`2026-07-15T${preset.value}:00`) : dayjs(preset.value)
  }));
}

function marksFor(control: BusinessControlMetadata) {
  return Object.fromEntries((control.marks ?? []).map((mark) => [mark.value, mark.label]));
}

function transferFor(control: BusinessControlMetadata) {
  return optionsFor(control).map((option) => ({ key: option.value, title: option.label, disabled: option.disabled }));
}

function testId(control: BusinessControlMetadata) {
  return `${props.idPrefix}-${control.fieldKey}`;
}
</script>

<template>
  <div class="control-grid" :data-testid="`${idPrefix}-fields`">
    <a-form-item
      v-for="control in controls"
      :key="control.fieldKey"
      :label="control.label"
      :required="control.required"
      :class="{ wide: ['Transfer', 'Upload', 'Textarea'].includes(control.family) }"
      :data-testid="`${testId(control)}-field`"
    >
      <a-auto-complete
        v-if="control.family === 'AutoComplete'"
        v-model:value="model[control.fieldKey]"
        :options="optionsFor(control)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        allow-clear
      />
      <a-cascader
        v-else-if="control.family === 'Cascader'"
        v-model:value="model[control.fieldKey]"
        :options="hierarchyFor(control)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        allow-clear
      />
      <a-checkbox-group
        v-else-if="control.family === 'Checkbox'"
        v-model:value="model[control.fieldKey]"
        :options="optionsFor(control)"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
      />
      <a-color-picker
        v-else-if="control.family === 'ColorPicker'"
        v-model:value="model[control.fieldKey]"
        :presets="[{ label: '业务标识色', colors: (control.presets ?? []).map((item) => item.value) }]"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        show-text
      />
      <a-date-picker
        v-else-if="control.family === 'DatePicker'"
        v-model:value="model[control.fieldKey]"
        :format="control.format ?? 'YYYY-MM-DD'"
        :presets="presetsFor(control)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        style="width: 100%"
      />
      <a-input
        v-else-if="control.family === 'Input'"
        v-model:value="model[control.fieldKey]"
        :maxlength="control.max"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        allow-clear
        show-count
      />
      <a-input-number
        v-else-if="control.family === 'InputNumber'"
        v-model:value="model[control.fieldKey]"
        :min="control.min"
        :max="control.max"
        :step="control.step"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        style="width: 100%"
      >
        <template #addonAfter>元</template>
      </a-input-number>
      <a-mentions
        v-else-if="control.family === 'Mentions'"
        v-model:value="model[control.fieldKey]"
        :options="optionsFor(control)"
        :prefix="control.prefixes ?? ['@']"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        :rows="2"
      />
      <a-radio-group
        v-else-if="control.family === 'Radio'"
        v-model:value="model[control.fieldKey]"
        :options="optionsFor(control)"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        option-type="button"
        button-style="solid"
      />
      <a-rate
        v-else-if="control.family === 'Rate'"
        v-model:value="model[control.fieldKey]"
        :count="control.max ?? 5"
        :allow-half="control.step === 0.5"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
      />
      <a-select
        v-else-if="control.family === 'Select'"
        v-model:value="model[control.fieldKey]"
        :options="optionsFor(control)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        allow-clear
      />
      <a-slider
        v-else-if="control.family === 'Slider'"
        v-model:value="model[control.fieldKey]"
        :min="control.min ?? 0"
        :max="control.max ?? 100"
        :step="control.step ?? 1"
        :marks="marksFor(control)"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        range
      />
      <a-switch
        v-else-if="control.family === 'Switch'"
        v-model:checked="model[control.fieldKey]"
        :checked-children="optionsFor(control)[0]?.label ?? '是'"
        :un-checked-children="optionsFor(control)[1]?.label ?? '否'"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
      />
      <a-time-picker
        v-else-if="control.family === 'TimePicker'"
        v-model:value="model[control.fieldKey]"
        :format="control.format ?? 'HH:mm'"
        :minute-step="control.step ?? 15"
        :presets="presetsFor(control, true)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        style="width: 100%"
      />
      <a-transfer
        v-else-if="control.family === 'Transfer'"
        v-model:target-keys="model[control.fieldKey]"
        :data-source="transferFor(control)"
        :render="(item: { title: string }) => item.title"
        :titles="['可选人员或范围', '已选择']"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        show-search
      />
      <a-tree-select
        v-else-if="control.family === 'TreeSelect'"
        v-model:value="model[control.fieldKey]"
        :tree-data="hierarchyFor(control, true)"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        tree-default-expand-all
        allow-clear
      />
      <template v-else-if="control.family === 'Upload'">
        <a-upload
          v-model:file-list="model[control.fieldKey]"
          name="file"
          action="/api/uploads"
          :accept="(control.accept ?? []).join(',')"
          :max-count="control.maxFiles ?? 3"
          :aria-label="`${contextLabel}：${control.label}`"
          :data-testid="testId(control)"
        >
          <a-button>选择业务附件</a-button>
        </a-upload>
        <div class="field-help">最多 {{ control.maxFiles ?? 3 }} 个文件，单文件不超过 {{ Math.round((control.maxBytes ?? 262144) / 1024) }}KB</div>
      </template>
      <a-textarea
        v-else-if="control.family === 'Textarea'"
        v-model:value="model[control.fieldKey]"
        :maxlength="control.max"
        :placeholder="control.placeholder"
        :aria-label="`${contextLabel}：${control.label}`"
        :data-testid="testId(control)"
        :rows="4"
        allow-clear
        show-count
      />
    </a-form-item>
  </div>
</template>
