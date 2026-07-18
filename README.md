# Web2Skill Validation Client

Web2Skill 的独立黑盒验证项目。它提供具有真实业务属性、但只使用合成业务数据的企业采购与供应商管理站点，以及私有基准答案、脱敏 Codex 评分器和公共报告协议。

实现状态、信任边界与使用方式见 [`docs/README.zh-CN.md`](docs/README.zh-CN.md)。

```bash
pnpm install
pnpm dev
```

- 业务站点：`http://127.0.0.1:4391/table`
- 后端健康检查：`http://127.0.0.1:4390/api/health`

本项目不得成为 Web2Skill 的源码依赖。Web2Skill 只能把它当成外部网站，并消费最终匿名报告；真实客户、供应商、订单、人员、凭证和内部规则不得进入其可见面。
