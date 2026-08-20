---
name: support-assistant
version: 1.0.0
description: "基于租户知识库回答客户问题、总结会话并处理渠道入站消息。当用户要求客服问答、证据检索、会话总结或判断转人工时使用。"
type: workspace-skill
workspace: "D:/projects/电商"
workspace_database: "D:/projects/电商/data/workspace.db"
business_database: "D:/projects/电商/data/commercepilot.db"
tables:
  - knowledge_documents
  - conversations
  - messages
---

# 智能客服 Skill

## Purpose

对租户知识进行确定性检索，可选调用现有 OpenAI Responses 提供方，返回答案、证据、置信度和人工接管状态；同时支持 Chatwoot 入站消息编排。

## Natural-language triggers

- “根据知识库回答这个客户”
- “这个问题是否应该转人工”
- “总结这段客服会话并提取未解决问题”
- “处理这条 Chatwoot 入站消息”

## Managed data

| Table | Responsibility |
| --- | --- |
| `knowledge_documents` | 租户 FAQ/知识来源 |
| `conversations` | 渠道会话、联系人、状态和 handoff |
| `messages` | 客户/助手消息、提供方和置信度 |

## Programmatic interface

| Action | Mode | Engine | Purpose |
| --- | --- | --- | --- |
| `answer` | realtime | native | 调用现有 FAQ/OpenAI 服务并记录会话 |
| `summarize_conversation` | realtime | cli | 总结会话、意图和接管建议 |
| `ingest_channel_message` | async | native | 验证并处理 Chatwoot 事件 |

```python
result = execute({
    "action": "answer",
    "params": {
        "tenant_id": "demo",
        "question": "这个杯子可以放洗碗机吗？",
        "channel": "web",
        "dry_run": True
    }
})
```

## Business rules

1. 只检索当前 `tenant_id` 的知识和会话。
2. 回答必须返回 citations、confidence、provider 与 handoff。
3. 低置信度、退款执行、投诉、法律、安全、隐私和高风险承诺必须转人工。
4. 未配置 OpenAI 或提供方失败时回退本地 FAQ；不能把失败伪装成模型回答。
5. Chatwoot Webhook 必须验签并忽略非客户入站事件。
6. 日志对联系人和消息中的敏感信息做摘要/脱敏。

## AI summary output

`summarize_conversation` 返回 summary、intent、handoff，可附 unresolved_items；不得执行退款、改订单或代表企业作法律承诺。

## Error handling

- 无知识证据：返回低置信度并 handoff，不编造答案。
- 渠道不支持：明确拒绝。
- 模型不可用：回退 FAQ；FAQ 也无结果则转人工。
- Webhook 重复：按 external_event_id 幂等忽略。

## Non-responsibilities

不修改订单、退款、连接凭据、商品或发布任务。
