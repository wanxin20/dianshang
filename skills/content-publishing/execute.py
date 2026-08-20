"""Programmatic entry point for content-publishing."""

from pathlib import Path
import sys

SKILLS_DIR = Path(__file__).resolve().parent.parent
if str(SKILLS_DIR) not in sys.path:
    sys.path.insert(0, str(SKILLS_DIR))

from runtime import execute_skill, legacy_request

SKILL_DIR = Path(__file__).resolve().parent


def _publish(params: dict, scheduled: bool) -> dict:
    body = {
        "tenantId": params["tenant_id"],
        "platform": params["platform"],
        "connectionId": params.get("connection_id"),
        "content": params["content"],
        "mediaUrls": params.get("media_urls", []),
        "mode": "schedule" if scheduled else "now",
        "scheduledAt": params.get("scheduled_at"),
        "dryRun": params.get("dry_run", True),
        "maxAttempts": params.get("max_attempts", 3),
        "runNow": not scheduled,
    }
    body = {key: value for key, value in body.items() if value is not None}
    if params.get("preview_request", False):
        return {"dry_run": True, "request": {"method": "POST", "path": "/api/publish-jobs", "body": body}}
    return legacy_request("POST", "/api/publish-jobs", body=body, timeout_seconds=60)


def publish_content(params: dict) -> dict:
    return _publish(params, False)


def schedule_publish(params: dict) -> dict:
    return _publish(params, True)


def execute(params: dict) -> dict:
    return execute_skill(
        SKILL_DIR,
        params,
        {
            "publish_content": publish_content,
            "schedule_publish": schedule_publish,
        },
    )
