---
name: "search-supplier-catalog"
description: "查询企业供应商目录并读取准入详情"
---

# Supplier catalog search

Call `search_supplier_catalog` with the approved input contract.

## Inputs

- Use the recorded query and paging inputs.
- Provide the service province first, then select a service city returned for that province.
- Never invent a city or reuse a city that belongs to a different province.
- Do not invent a supplier identifier.

## Safety

- This operation is read-only.
- Authentication is runtime-only.
