import operation from "../operation.json" with { type: "json" };

const plan = operation;
const runtimeSecretMarker = "[REDACTED_RUNTIME_SECRET]";

function getNestedValue(value, segments) {
  let cursor = value;
  for (const segment of segments) cursor = cursor?.[segment];
  return cursor;
}

function setNestedValue(target, segments, value) {
  let cursor = target;
  for (const segment of segments.slice(0, -1)) cursor = cursor[segment] ??= {};
  cursor[segments.at(-1)] = value;
}

export function prepareStep(step, input, outputs) {
  let urlText = step.url;
  const url = new URL(step.url);
  const body = step.bodyTemplate === undefined ? undefined : structuredClone(step.bodyTemplate);
  for (const binding of step.bindings) {
    const value = binding.source.kind === "input"
      ? input[binding.source.inputName]
      : getNestedValue(outputs.get(binding.source.stepId), binding.source.path);
    if (binding.location === "path") urlText = urlText.replace(`{${binding.path.join(".")}}`, encodeURIComponent(String(value)));
    else if (binding.location === "query") url.searchParams.set(binding.path.join("."), String(value));
    else if (body !== undefined) setNestedValue(body, binding.path, value);
  }
  const prepared = new URL(urlText);
  for (const [key, value] of url.searchParams) prepared.searchParams.set(key, value);
  return { url: prepared, init: { method: step.method, headers: step.headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) } };
}

function sanitizeRuntimeValue(value) {
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, nested]) => [
      key,
      /token|secret|credential|password|cookie|authorization/i.test(key) ? runtimeSecretMarker : sanitizeRuntimeValue(nested),
    ]));
  }
  return value;
}

export async function execute(input, context = {}) {
  const outputs = new Map();
  for (const step of plan.steps) {
    const prepared = prepareStep(step, input, outputs);
    const response = await (context.fetch ?? fetch)(prepared.url, prepared.init);
    if (!step.successStatusCodes.includes(response.status)) throw new Error("request failed");
    outputs.set(step.stepId, await response.json());
  }
  return sanitizeRuntimeValue(outputs.get(plan.outputStepId));
}
