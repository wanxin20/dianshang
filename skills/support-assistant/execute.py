"""Programmatic entry point for support-assistant."""

from pathlib import Path
import sys

SKILLS_DIR = Path(__file__).resolve().parent.parent
if str(SKILLS_DIR) not in sys.path:
    sys.path.insert(0, str(SKILLS_DIR))

from runtime import execute_skill, legacy_request

SKILL_DIR = Path(__file__).resolve().parent


def answer(params: dict) -> dict:
    body = {
        "tenantId": params["tenant_id"],
        "question": params["question"],
        "channel": params.get("channel", "web"),
        "externalConversationId": params.get("external_conversation_id"),
        "contactName": params.get("contact_name"),
    }
    body = {key: value for key, value in body.items() if value is not None}
    if params.get("dry_run", False):
        return {"dry_run": True, "request": {"method": "POST", "path": "/api/support/answer", "body": body}}
    return legacy_request("POST", "/api/support/answer", body=body, timeout_seconds=90)


def ingest_channel_message(params: dict) -> dict:
    if params.get("dry_run", False):
        return {
            "dry_run": True,
            "accepted": True,
            "channel": params["channel"],
            "external_event_id": params["external_event_id"],
        }
    if params["channel"] != "chatwoot":
        raise RuntimeError("only chatwoot channel ingestion is currently supported")
    return legacy_request("POST", "/webhooks/chatwoot", body=params["event"], timeout_seconds=90)


def execute(params: dict) -> dict:
    return execute_skill(
        SKILL_DIR,
        params,
        {
            "answer": answer,
            "ingest_channel_message": ingest_channel_message,
        },
    )
