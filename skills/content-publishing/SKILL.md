---
name: content-publishing
version: 1.0.0
description: "审核并发布跨渠道内容。当用户要求检查文案、演练发布、立即发布或定时发布时使用；真实发布始终需要显式确认。"
type: workspace-skill
workspace: "D:/projects/电商"
workspace_database: "D:/projects/电商/data/workspace.db"
business_database: "D:/projects/电商/data/commercepilot.db"
tables:
  - publish_jobs
  - audit_logs
---

# 内容发布 Skill

## Purpose

统一内容审核、渠道载荷适配、演练、Postiz/Webhook 发布、重试和审计。内容审核可以使用 AI CLI；真实执行继续复用现有发布适配器和安全策略。

## Natural-language triggers

- “检查这段 Instagram/TikTok 文案有没有风险”
- “先演练发布这条新品内容”
- “现在发布”“明天上午 9 点发布”

## Managed data

| Table | Responsibility |
| --- | --- |
| `publish_jobs` | 渠道、内容、媒体、模式、计划时间、状态和外部结果 |
| `audit_logs` | 发布创建、执行、失败和外部提供方摘要 |

`connections` 仅只读；本 Skill 永不返回连接密钥。

## Programmatic interface

| Action | Mode | Engine | Purpose |
| --- | --- | --- | --- |
| `review_content` | realtime | cli | 分析渠道适配、风险和缺失信息 |
| `publish_content` | async | native | 创建立即发布任务，默认演练 |
| `schedule_publish` | scheduled | native | 创建未来发布任务，默认演练 |

```python
result = execute({
    "action": "publish_content",
    "params": {
        "tenant_id": "demo",
        "platform": "instagram",
        "content": "新品保温杯上线",
        "dry_run": True,
        "preview_request": True
    }
})
```

## Business rules

1. `dry_run` 缺省值为 true；调用方不得通过省略字段触发真实发布。
2. 真实发布需要有效连接、明确 `connection_id` 和 UI 二次确认。
3. 删除、退款、法律承诺等危险内容不得自动生成可执行动作。
4. 媒体 URL 受 HTTPS/SSRF 策略约束，最多 20 个。
5. 发布请求使用幂等键，外部超时后先查询结果再决定重试。
6. 日志仅保存内容摘要和外部响应摘要，不保存凭据。

## AI review output

`review_content` 返回 approved、risks、suggestions，并区分阻塞问题与优化建议。AI 审核不是平台政策的法律保证；上线前仍由内容负责人确认。

## Error handling

- 缺少内容/平台：`VALIDATION_ERROR`
- 无有效连接：业务任务失败，不降级到未知渠道
- 真实发布未确认：拒绝并提示先演练
- 外部适配器错误：进入 failed，可安全重试并显示 execution_id

## Non-responsibilities

不负责平台 OAuth、商品采集或客服自动回复。
