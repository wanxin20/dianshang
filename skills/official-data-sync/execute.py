"""Programmatic entry point for official-data-sync."""

from pathlib import Path
import sys

SKILLS_DIR = Path(__file__).resolve().parent.parent
if str(SKILLS_DIR) not in sys.path:
    sys.path.insert(0, str(SKILLS_DIR))

from runtime import execute_skill, legacy_request

SKILL_DIR = Path(__file__).resolve().parent


def validate_connection(params: dict) -> dict:
    if params.get("dry_run", False):
        return {
            "dry_run": True,
            "connection_id": params["connection_id"],
            "resources": params["resources"],
            "checks": ["tenant", "connection_status", "resource_capability", "credential_presence"],
        }
    result = legacy_request("GET", "/api/connections", query={"tenantId": params["tenant_id"]})
    connection = next((item for item in result.get("connections", []) if item.get("id") == params["connection_id"]), None)
    if connection is None:
        raise RuntimeError("connection not found")
    return {"valid": connection.get("status") in {"ready", "configured"}, "connection": connection}


def _sync(params: dict, run_now: bool) -> dict:
    body = {
        "tenantId": params["tenant_id"],
        "connectionId": params["connection_id"],
        "resources": params["resources"],
        "maxAttempts": params.get("max_attempts", 3),
        "runNow": run_now,
    }
    if not run_now:
        body["intervalMinutes"] = params["interval_minutes"]
    if params.get("dry_run", False):
        return {"dry_run": True, "request": {"method": "POST", "path": "/api/sync-jobs", "body": body}}
    return legacy_request("POST", "/api/sync-jobs", body=body, timeout_seconds=120)


def run_sync(params: dict) -> dict:
    return _sync(params, True)


def schedule_sync(params: dict) -> dict:
    return _sync(params, False)


def execute(params: dict) -> dict:
    return execute_skill(
        SKILL_DIR,
        params,
        {
            "validate_connection": validate_connection,
            "run_sync": run_sync,
            "schedule_sync": schedule_sync,
        },
    )
