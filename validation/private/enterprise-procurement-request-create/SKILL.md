---
name: "create-procurement-request"
description: "校验供应商准入并创建企业采购申请"
---

# Procurement request creation

Call `create_procurement_request` only after confirming the write.

## Inputs

- Supply the recorded request and attachment inputs.
- Preserve the validation-to-create binding.

## Safety

- This operation creates a local test record.
- Never retry the write automatically.
