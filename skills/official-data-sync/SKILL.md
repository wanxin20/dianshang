---
name: official-data-sync
version: 1.0.0
description: "通过企业授权连接同步官方商品、库存、订单、退货、内容与分析数据。当用户要求校验连接、立即同步或创建周期同步时使用。"
type: workspace-skill
workspace: "D:/projects/电商"
workspace_database: "D:/projects/电商/data/workspace.db"
business_database: "D:/projects/电商/data/commercepilot.db"
tables:
  - sync_jobs
  - platform_records
---

# 官方数据同步 Skill

## Purpose

在不复制各平台连接器实现的前提下，统一编排已授权账号的数据同步、令牌刷新、游标推进、标准化和重试。它是确定性的多步骤工作流 Skill，不使用 LLM 修改官方数据。

## Natural-language triggers

- “检查这个 Shopify/Amazon/Walmart 连接能否同步库存”
- “立即同步这个账号的商品、库存和订单”
- “每 30 分钟同步一次订单和退货”

## Managed data

| Table | Responsibility |
| --- | --- |
| `sync_jobs` | 同步资源、游标、计数、周期、状态和重试 |
| `platform_records` | 标准化后的商品/库存/订单/退货/内容/分析记录 |

`connections` 仅只读。连接创建、OAuth 和密钥轮换继续由确定性连接 API 负责。

## Programmatic interface

| Action | Mode | Engine | Purpose |
| --- | --- | --- | --- |
| `validate_connection` | realtime | native | 校验连接、资源能力和授权前置条件 |
| `run_sync` | async | native | 创建并运行一次同步 |
| `schedule_sync` | scheduled | native | 创建周期同步 |

```python
result = execute({
    "action": "run_sync",
    "params": {
        "tenant_id": "demo",
        "connection_id": "connection-id",
        "resources": ["products", "inventory", "orders"],
        "dry_run": True
    }
})
```

## Business rules

1. 每次调用必须携带 `tenant_id` 与 `connection_id`。
2. 同步前读取连接器能力目录；任何不支持的资源都应在创建任务前拒绝。
3. 令牌刷新使用现有连接安全仓储，明文不得进入 workspace.db、日志或响应。
4. 平台记录以 tenant + connection + resource_type + external_id 幂等更新。
5. 游标只在当前批次成功提交后推进；失败任务保持可重试。
6. scheduled 动作最小间隔 5 分钟，遵循平台限流和 backoff。

## Error handling

- 连接不存在：明确返回 connection not found。
- 资源不受支持：返回兼容服务的 400 语义，不创建部分任务。
- 授权过期：业务任务进入 needs_auth/error，不能无限重试。
- 外部限流：按连接器 Retry-After/backoff 重试并记录计数。

## Non-responsibilities

不创建连接、不处理 OAuth UI、不采集竞品页面、不生成内容。
