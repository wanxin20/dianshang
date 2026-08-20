---
name: task-scheduler
description: CommercePilot 统一任务调度中心，负责拾取、执行、超时处理、退避重试与队列统计。
version: 1.0.0
workspace_database: data/workspace.db
execution: native
---

# Task Scheduler

## 何时使用

- “执行待处理任务”“跑一次任务队列” → `run_once`
- “查看任务队列状态” → `stats`
- “重试失败任务” → `retry_failed`
- “持续运行调度器” → `run_loop`（仅 CLI/运维使用，不从同步 HTTP 请求触发）

## 行为边界

1. 只读写 `data/workspace.db` 的 `_task_queue`、`_task_types` 与 `_skill_data`。
2. 单次最多拾取 50 个任务，默认 10 个；使用 `BEGIN IMMEDIATE` 避免多进程重复领取。
3. 执行目标 Skill 时以 `task_type` 作为 action，并把队列 `params` 原样作为 Skill params。
4. 任务失败时指数退避：1、2、4 分钟，达到 `max_retries` 后进入 `failed`。
5. 运行超过 300 秒的任务在下一轮被标记为超时。
6. 状态变化写入 `_skill_data` 持久事件，供 SSE 通知层读取。

## 安全规则

- 不直接访问或修改业务数据库。
- 不打印连接凭据或完整敏感参数。
- `run_loop` 是阻塞操作，必须由独立进程启动。
- 终态任务不会被自动重复执行；只有显式重试可重置失败任务。

## 示例

```json
{"action":"run_once","params":{"max_tasks":10}}
```

```json
{"action":"stats","params":{}}
```
