"""SQLite-backed task queue and single-process dispatcher."""

from __future__ import annotations

import argparse
import importlib.util
import json
import sqlite3
import sys
import time
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_DB = ROOT / "data" / "workspace.db"
SKILLS_DIR = ROOT / "skills"
DEFAULT_POLL_INTERVAL = 10
DEFAULT_MAX_TASKS = 10
DEFAULT_TIMEOUT_SECONDS = 300


def connection() -> sqlite3.Connection:
    result = sqlite3.connect(WORKSPACE_DB, timeout=10)
    result.row_factory = sqlite3.Row
    result.execute("PRAGMA journal_mode=WAL")
    result.execute("PRAGMA busy_timeout=5000")
    result.execute("PRAGMA foreign_keys=ON")
    return result


def parse_json(value: str | None) -> dict[str, Any]:
    if not value:
        return {}
    parsed = json.loads(value)
    return parsed if isinstance(parsed, dict) else {"value": parsed}


def run_skill(skill_id: str, task_type: str, params: dict[str, Any], task_id: int) -> dict[str, Any]:
    execute_path = SKILLS_DIR / skill_id / "execute.py"
    if not execute_path.exists():
        raise RuntimeError(f"Skill execute.py not found: {skill_id}")
    name = f"scheduled_{skill_id.replace('-', '_')}_{uuid.uuid4().hex[:8]}"
    spec = importlib.util.spec_from_file_location(name, execute_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Unable to load Skill: {skill_id}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    result = module.execute({"action": task_type, "params": params, "task_id": task_id})
    if not isinstance(result, dict) or not result.get("success"):
        raise RuntimeError(str(result.get("error", "Skill returned an unsuccessful result") if isinstance(result, dict) else result))
    return result


def publish_task_event(db: sqlite3.Connection, task_id: int, status: str, detail: dict[str, Any] | None = None) -> None:
    value = json.dumps({"type": "task.updated", "task_id": task_id, "status": status, "detail": detail or {}, "timestamp": datetime.now(timezone.utc).isoformat()}, ensure_ascii=False)
    db.execute(
        """INSERT INTO _skill_data(skill_id,key,value,updated_at) VALUES ('task-scheduler',?,?,datetime('now'))
           ON CONFLICT(skill_id,key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')""",
        (f"event:{task_id}", value),
    )


class TaskQueue:
    def stats(self) -> dict[str, int]:
        with connection() as db:
            rows = db.execute("SELECT status, COUNT(*) count FROM _task_queue GROUP BY status").fetchall()
        return {row["status"]: int(row["count"]) for row in rows}

    def retry_failed(self, limit: int = 100) -> int:
        with connection() as db:
            ids = [row[0] for row in db.execute("SELECT id FROM _task_queue WHERE status='failed' AND retry_count < max_retries ORDER BY updated_at LIMIT ?", (limit,)).fetchall()]
            if ids:
                marks = ",".join("?" for _ in ids)
                db.execute(f"UPDATE _task_queue SET status='pending', error_message=NULL, scheduled_at=NULL, updated_at=datetime('now') WHERE id IN ({marks})", ids)
        return len(ids)

    def create(self, *, skill_id: str, task_type: str, title: str, params: dict[str, Any], priority: int = 0, scheduled_at: str | None = None, max_retries: int = 3) -> int:
        with connection() as db:
            cursor = db.execute(
                """INSERT INTO _task_queue(task_type,title,skill_id,params,status,priority,scheduled_at,max_retries)
                   VALUES(?,?,?,?, 'pending',?,?,?)""",
                (task_type, title, skill_id, json.dumps(params, ensure_ascii=False), priority, scheduled_at, max_retries),
            )
        return int(cursor.lastrowid)


class Dispatcher:
    def __init__(self, timeout_seconds: int = DEFAULT_TIMEOUT_SECONDS):
        self.timeout_seconds = timeout_seconds

    def _expire_timeouts(self) -> int:
        with connection() as db:
            cursor = db.execute(
                """UPDATE _task_queue SET status='failed', error_message='Task timed out', completed_at=datetime('now'), updated_at=datetime('now')
                   WHERE status='running' AND started_at IS NOT NULL
                     AND (julianday('now') - julianday(started_at)) * 86400 > ?""",
                (self.timeout_seconds,),
            )
        return int(cursor.rowcount)

    def _claim(self, max_tasks: int) -> list[dict[str, Any]]:
        db = connection()
        try:
            db.execute("BEGIN IMMEDIATE")
            rows = db.execute(
                """SELECT * FROM _task_queue
                   WHERE status='pending' AND (scheduled_at IS NULL OR julianday(scheduled_at) <= julianday('now'))
                   ORDER BY priority DESC, created_at ASC LIMIT ?""",
                (max_tasks,),
            ).fetchall()
            claimed: list[dict[str, Any]] = []
            for row in rows:
                cursor = db.execute(
                    "UPDATE _task_queue SET status='running', started_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND status='pending'",
                    (row["id"],),
                )
                if cursor.rowcount:
                    claimed.append(dict(row))
                    publish_task_event(db, int(row["id"]), "running")
            db.commit()
            return claimed
        finally:
            db.close()

    def run_once(self, max_tasks: int = DEFAULT_MAX_TASKS) -> dict[str, Any]:
        expired = self._expire_timeouts()
        tasks = self._claim(max(1, min(50, max_tasks)))
        details: list[dict[str, Any]] = []
        completed = failed = retried = 0
        for task in tasks:
            task_id = int(task["id"])
            try:
                result = run_skill(task["skill_id"], task["task_type"], parse_json(task.get("params")), task_id)
                with connection() as db:
                    db.execute(
                        """UPDATE _task_queue SET status='completed',result=?,error_message=NULL,completed_at=datetime('now'),updated_at=datetime('now') WHERE id=?""",
                        (json.dumps(result, ensure_ascii=False), task_id),
                    )
                    publish_task_event(db, task_id, "completed", {"execution_id": result.get("execution_id")})
                    task_params = parse_json(task.get("params"))
                    recurrence = task_params.get("_recurrence") if isinstance(task_params, dict) else None
                    if task["task_type"] in {"collect_product", "collect_channel_batch"} and isinstance(recurrence, dict):
                        interval = max(5, int(recurrence.get("interval_minutes", 0)))
                        next_at = (datetime.now(timezone.utc) + timedelta(minutes=interval)).isoformat()
                        db.execute(
                            """INSERT INTO _task_queue(task_type,title,skill_id,params,status,priority,scheduled_at,max_retries)
                               VALUES(?,?,?,?, 'pending',?,?,?)""",
                            (
                                task["task_type"], task["title"], task["skill_id"], task["params"],
                                task["priority"], next_at, task["max_retries"],
                            ),
                        )
                completed += 1
                details.append({"task_id": task_id, "status": "completed", "execution_id": result.get("execution_id")})
            except Exception as error:
                retry_count = int(task["retry_count"]) + 1
                max_retries = int(task["max_retries"])
                should_retry = retry_count < max_retries
                backoff_seconds = 60 * (2 ** max(0, retry_count - 1))
                with connection() as db:
                    if should_retry:
                        db.execute(
                            """UPDATE _task_queue SET status='pending',retry_count=?,error_message=?,scheduled_at=datetime('now', ?),started_at=NULL,updated_at=datetime('now') WHERE id=?""",
                            (retry_count, str(error)[:2000], f"+{backoff_seconds} seconds", task_id),
                        )
                        status = "retrying"
                        retried += 1
                    else:
                        db.execute(
                            """UPDATE _task_queue SET status='failed',retry_count=?,error_message=?,completed_at=datetime('now'),updated_at=datetime('now') WHERE id=?""",
                            (retry_count, str(error)[:2000], task_id),
                        )
                        status = "failed"
                        failed += 1
                    publish_task_event(db, task_id, status, {"error": str(error)[:500], "retry_count": retry_count})
                details.append({"task_id": task_id, "status": status, "error": str(error)})
        return {"processed": len(tasks), "completed": completed, "failed": failed, "retried": retried, "expired": expired, "details": details}

    def run_loop(self, interval_seconds: int = DEFAULT_POLL_INTERVAL, max_tasks: int = DEFAULT_MAX_TASKS) -> None:
        print(f"[task-scheduler] interval={interval_seconds}s max_tasks={max_tasks}")
        while True:
            try:
                result = self.run_once(max_tasks=max_tasks)
                if result["processed"] or result["expired"]:
                    print(json.dumps(result, ensure_ascii=False))
                time.sleep(max(1, interval_seconds))
            except KeyboardInterrupt:
                return
            except Exception as error:
                print(f"[task-scheduler] loop error: {error}", file=sys.stderr)
                time.sleep(max(1, interval_seconds))


def main() -> None:
    parser = argparse.ArgumentParser(description="CommercePilot task scheduler")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--loop", action="store_true")
    parser.add_argument("--stats", action="store_true")
    parser.add_argument("--retry-failed", action="store_true")
    parser.add_argument("--interval", type=int, default=DEFAULT_POLL_INTERVAL)
    parser.add_argument("--max-tasks", type=int, default=DEFAULT_MAX_TASKS)
    args = parser.parse_args()
    if args.stats:
        result: Any = TaskQueue().stats()
    elif args.retry_failed:
        result = {"retried": TaskQueue().retry_failed()}
    elif args.loop:
        Dispatcher().run_loop(args.interval, args.max_tasks)
        return
    else:
        result = Dispatcher().run_once(args.max_tasks)
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
