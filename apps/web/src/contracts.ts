export interface SelectOption {
  label: string;
  value: string;
  disabled?: boolean;
}

export type ControlFamily = "AutoComplete" | "Cascader" | "Checkbox" | "ColorPicker" | "DatePicker" | "Input" | "InputNumber" | "Mentions" | "Radio" | "Rate" | "Select" | "Slider" | "Switch" | "TimePicker" | "Transfer" | "TreeSelect" | "Upload" | "Textarea";

export interface BusinessControlMetadata {
  fieldKey: string;
  family: ControlFamily;
  label: string;
  required: boolean;
  placeholder?: string;
  options?: Array<SelectOption & { parentValue?: string }>;
  min?: number;
  max?: number;
  step?: number;
  format?: string;
  marks?: Array<{ value: number; label: string }>;
  presets?: Array<{ label: string; value: string }>;
  accept?: string[];
  maxFiles?: number;
  maxBytes?: number;
  prefixes?: string[];
  defaultValue?: string | number | boolean | string[] | [number, number];
}
