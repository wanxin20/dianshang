---
name: product-intelligence
version: 3.0.0
description: "发现、批量采集和监控十个电商/公域渠道，沉淀自营商品、竞品商品、帖子、视频、主页与搜索结果，并生成证据化 Agent 情报。"
type: workspace-skill
workspace: "D:/projects/电商"
workspace_database: "D:/projects/电商/data/workspace.db"
business_database: "D:/projects/电商/data/commercepilot.db"
tables:
  - crawler_sources
  - crawler_runs
  - crawler_batches
  - crawler_items
  - intelligence_products
  - intelligence_snapshots
  - agent_analysis_reports
  - agent_recommendations
---

# 商品情报 Skill

## Purpose

把 Amazon、Facebook、eBay、Instagram、Walmart、TikTok、AliExpress、Google、Shopify 独立站和 YouTube 的公开入口统一成“发现 → 批量采集 → 单条失败隔离 → 数据入库 → 周期监控”工作流。商品写入 `ecommerce_intelligence.v1.0`；帖子、视频、主页和搜索结果保存在渠道条目中。

## Natural-language triggers

- “找出创维在十个渠道的商品和内容”
- “从这个店铺/品牌主页发现 20 条并采集”
- “每 24 小时监控一次创维和 TCL”
- “查看被拦截、失败和成功的条目”

## Managed data

| Table | Responsibility |
| --- | --- |
| `crawler_sources` | 渠道、入口 URL、品牌、市场、批次上限、频率和启停状态 |
| `crawler_batches` | 一次发现/采集批次及发现、成功、失败、拦截计数 |
| `crawler_items` | 商品、帖子、视频、主页和搜索结果逐条状态与解析结果 |
| `crawler_runs` | 单商品页面的 robots 结果、错误和数据产物 ID |
| `intelligence_products` | 自营/竞品统一商品主数据 |
| `intelligence_snapshots` | 商品公开字段和指标快照 |
| `agent_analysis_reports` | 严格 Schema 校验的情报报告 |
| `agent_recommendations` | 报告建议、风险和执行边界 |

DDL 权威源为 `data/migrations/002_intelligence_contract.sql`、`004_public_crawler.sql` 和 `005_channel_collection.sql`。

## Actions

| Action | Mode | Purpose |
| --- | --- | --- |
| `list_channels` | realtime/native | 查看十渠道能力目录 |
| `discover_channel` | async/native | 从入口发现商品/内容链接并保存批次 |
| `collect_channel_batch` | async/native | 发现并逐条采集，隔离失败并入库 |
| `schedule_channel_collection` | scheduled/native | 创建重复执行的渠道监控任务 |
| `collect_product` | async/native | 兼容：立即采集单个商品页 |
| `schedule_collection` | scheduled/native | 兼容：周期采集单个商品页 |
| `import_snapshot` | realtime/native | 导入企业商品与指标 |
| `analyze_product` | realtime/cli | 分析商品趋势、证据与建议 |
| `ingest_contract_product` | realtime/native | 导入 v1.0 商品主数据 |
| `ingest_contract_snapshot` | realtime/native | 导入 v1.0 类型化快照 |
| `analyze_portfolio` | realtime/cli | 生成组合/差距分析 |
| `save_analysis_report` | realtime/native | 校验并保存报告与建议 |

示例：

```python
result = execute({
    "action": "collect_channel_batch",
    "params": {
        "tenant_id": "demo",
        "channel": "shopify",
        "entry_url": "https://www.skyworthusa.com/collections/all",
        "brand": "SKYWORTH",
        "ownership": "owned",
        "marketplace": "US",
        "limit": 20,
        "access_mode": "operator_controlled"
    }
})
```

## Collection rules

1. `crawler_sources` 的入口 URL、品牌、市场、条数和频率是技术运行范围，不代表授权证明，也不要求上传授权材料。
2. 仅允许 HTTPS；拒绝凭据型 URL、回环、私网、链路本地和保留地址；重定向后再次检查目标。
3. HTTP/Cheerio 对 robots.txt 采用 fail-closed。`operator_controlled` + 本机 Playwright 记为 `operator_recorded`：仍打开公开页，但不自动登录、不解验证码。
4. Amazon、eBay、AliExpress、Facebook、Instagram、Google 默认连接本机 Edge/Chrome（CDP `127.0.0.1:9222`），复用该窗口登录态。验证码或登录墙需操作员在窗口中处理。不做代理轮换，不从磁盘读取 Cookie 文件。
5. 每条结果记录来源 URL、时间、解析器版本和原始错误；批次内单条失败不影响其他条目继续。
6. 不可验证字段保持空值；展示销量等弱指标必须保留 `public_page` 来源和置信度，不推断真实订单量。

## Analysis rules

1. 所有 `evidence_ids` 必须回指同一报告证据，并包含来源、时间、置信度和估计标记。
2. 不可得的 CTR/CVR/ROAS 留空或明确标记第三方估计。
3. 价格、预算、库存或下架建议必须人工确认，不自动执行。
4. CLI 不可用时返回明确错误，不伪造分析。

## Errors and non-responsibilities

- 合同错误：`VALIDATION_ERROR`；未知动作：`UNKNOWN_ACTION`；执行失败：`EXECUTION_ERROR`。
- 本 Skill 不管理账号密码、验证码处理、订单提交、内容发布或客服会话。
