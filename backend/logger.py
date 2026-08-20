"""CommercePilot unified execution audit logger."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path
from typing import Any

WORKSPACE_DB = Path(__file__).resolve().parent.parent / "data" / "workspace.db"
ALLOWED_SORTS = {"id", "started_at", "completed_at", "duration_ms", "skill_id", "status", "cost_usd"}


def _connection() -> sqlite3.Connection:
    connection = sqlite3.connect(WORKSPACE_DB, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA busy_timeout=5000")
    return connection


def _json_value(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    try:
        return json.loads(value)
    except (json.JSONDecodeError, TypeError):
        return value


def query_logs(
    *,
    skill_id: str | None = None,
    status: str | None = None,
    trigger_source: str | None = None,
    page: int = 1,
    page_size: int = 20,
    sort_by: str = "started_at",
    sort_order: str = "desc",
) -> dict[str, Any]:
    clauses: list[str] = []
    values: list[Any] = []
    for column, value in (("skill_id", skill_id), ("status", status), ("trigger_source", trigger_source)):
        if value:
            clauses.append(f"{column} = ?")
            values.append(value)
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    sort_by = sort_by if sort_by in ALLOWED_SORTS else "started_at"
    sort_order = "asc" if sort_order.lower() == "asc" else "desc"
    page = max(1, page)
    page_size = min(100, max(1, page_size))
    with _connection() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM _execution_log {where}", values).fetchone()[0])
        rows = connection.execute(
            f"SELECT * FROM _execution_log {where} ORDER BY {sort_by} {sort_order} LIMIT ? OFFSET ?",
            [*values, page_size, (page - 1) * page_size],
        ).fetchall()
    data = []
    for row in rows:
        item = dict(row)
        item["params"] = _json_value(item.get("params"))
        item["result"] = _json_value(item.get("result"))
        data.append(item)
    return {"data": data, "total": total, "page": page, "page_size": page_size}


def get_stats() -> dict[str, int | float]:
    with _connection() as connection:
        counts = {row[0]: int(row[1]) for row in connection.execute("SELECT status, COUNT(*) FROM _execution_log GROUP BY status")}
        completed = counts.get("completed", 0)
        failed = counts.get("failed", 0)
        terminal = completed + failed
        aggregates = connection.execute(
            "SELECT COALESCE(AVG(duration_ms), 0), COALESCE(SUM(cost_usd), 0), COUNT(DISTINCT skill_id) FROM _execution_log"
        ).fetchone()
    return {
        "total": sum(counts.values()),
        "started": counts.get("started", 0),
        "completed": completed,
        "failed": failed,
        "success_rate": round(completed / terminal * 100, 1) if terminal else 0.0,
        "avg_duration_ms": round(float(aggregates[0]), 1),
        "total_cost_usd": round(float(aggregates[1]), 6),
        "active_skills": int(aggregates[2]),
    }
