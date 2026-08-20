#!/usr/bin/env python3
"""Programmatic entrypoint for task-scheduler."""

from __future__ import annotations

import json
import sys
import time
import uuid
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from task_queue import Dispatcher, TaskQueue


def execute(payload: dict[str, Any]) -> dict[str, Any]:
    action = payload.get("action", "run_once")
    params = payload.get("params") or {}
    execution_id = f"exec_{uuid.uuid4().hex[:16]}"
    started = time.perf_counter()
    try:
        if action == "run_once":
            data = Dispatcher().run_once(int(params.get("max_tasks", 10)))
        elif action == "stats":
            data = TaskQueue().stats()
        elif action == "retry_failed":
            data = {"retried": TaskQueue().retry_failed(int(params.get("limit", 100)))}
        elif action == "run_loop":
            Dispatcher().run_loop(int(params.get("interval_seconds", 10)), int(params.get("max_tasks", 10)))
            data = {"stopped": True}
        else:
            return {"success": False, "code": "UNKNOWN_ACTION", "error": f"unknown action: {action}"}
        return {"success": True, "data": data, "execution_id": execution_id, "duration_ms": int((time.perf_counter() - started) * 1000), "engine": "native"}
    except Exception as error:
        return {"success": False, "code": "EXECUTION_ERROR", "error": str(error), "execution_id": execution_id, "duration_ms": int((time.perf_counter() - started) * 1000), "engine": "native"}


if __name__ == "__main__":
    request = json.loads(sys.stdin.read() or "{}")
    print(json.dumps(execute(request), ensure_ascii=False))
