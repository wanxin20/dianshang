"""Phase 7 live end-to-end verification against Vite → FastAPI → Skill/DB."""

from __future__ import annotations

import json
import sqlite3
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any

import httpx

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from task_queue import Dispatcher

BASE = "http://127.0.0.1:5173/api/v1"
WORKSPACE_DB = ROOT / "data" / "workspace.db"
BUSINESS_DB = ROOT / "data" / "commercepilot.db"


def request(method: str, path: str, **kwargs: Any) -> httpx.Response:
    response = httpx.request(method, f"{BASE}{path}", timeout=30, **kwargs)
    response.raise_for_status()
    return response


def verify_all_skills() -> dict[str, str]:
    cases = {
        "product-intelligence": {"action": "ingest_contract_product", "params": {"tenant_id": "demo", "product": {"ownership": "competitor", "platform": "amazon", "marketplace": "US", "entity_id": "TEST000001", "product_name": "Phase 7 contract preview"}, "dry_run": True}},
        "official-data-sync": {"action": "validate_connection", "params": {"tenant_id": "demo", "connection_id": "demo-mock-facebook", "resources": ["content"], "dry_run": True}},
        "content-publishing": {"action": "publish_content", "params": {"tenant_id": "demo", "platform": "facebook", "content": "Phase 7 dry-run", "dry_run": True, "preview_request": True}},
        "support-assistant": {"action": "ingest_channel_message", "params": {"tenant_id": "demo", "channel": "chatwoot", "external_event_id": "phase7-dry-run", "event": {"type": "message_created", "content": "dry-run"}, "dry_run": True}},
        "task-scheduler": {"action": "stats", "params": {}},
    }
    results: dict[str, str] = {}
    for skill_id, payload in cases.items():
        result = request("POST", f"/skills/{skill_id}/execute", json=payload).json()
        if not result.get("success"):
            raise AssertionError(f"{skill_id} failed: {result}")
        results[skill_id] = str(result.get("engine", "native"))
    return results


def verify_skill_db_ui() -> dict[str, Any]:
    suffix = uuid.uuid4().hex[:10]
    record_id = f"phase7-intelligence-{suffix}"
    entity_id = f"PHASE7-{suffix}"
    title = f"Phase 7 Data Contract Product {suffix}"
    payload = {"action": "ingest_contract_product", "params": {"tenant_id": "demo", "product": {"record_id": record_id, "ownership": "owned", "platform": "amazon", "marketplace": "US", "entity_id": entity_id, "internal_sku": f"SKU-{suffix}", "product_name": title, "currency": "USD", "data_source_type": "owned_api", "confidence": 1, "data_quality_status": "valid"}}}
    result = request("POST", "/skills/product-intelligence/execute", json=payload).json()
    if not result.get("success"):
        raise AssertionError(result)
    with sqlite3.connect(BUSINESS_DB) as connection:
        row = connection.execute("SELECT record_id,product_name FROM intelligence_products WHERE tenant_id=? AND record_id=?", ("demo", record_id)).fetchone()
    if not row:
        raise AssertionError("Skill write did not reach business DB")
    try:
        api_rows = request("GET", "/intelligence/products", params={"product_name": title, "ownership": "owned", "page": 1, "page_size": 10}).json()["data"]
        if not any(item["record_id"] == record_id for item in api_rows):
            raise AssertionError("DB row not visible through UI data API")
        routes = {}
        for path in ("products", "competitors", "analysis"):
            page = httpx.get(f"http://127.0.0.1:5173/{path}", timeout=10)
            page.raise_for_status()
            if 'id="root"' not in page.text:
                raise AssertionError(f"Vite {path} route did not render app shell")
            routes[path] = page.status_code
        return {"record_id": record_id, "execution_id": result.get("execution_id"), "api_visible": True, "ui_routes": routes}
    finally:
        request("DELETE", f"/intelligence/products/{record_id}")


def verify_public_crawler() -> dict[str, Any]:
    expected_channels = ["amazon", "facebook", "ebay", "instagram", "walmart", "tiktok", "aliexpress", "google", "shopify", "youtube"]
    channels = request("GET", "/crawler/channels").json()
    channel_ids = [item["id"] for item in channels.get("data", [])]
    if channel_ids != expected_channels:
        raise AssertionError(f"Ten-channel catalog mismatch: {channel_ids}")
    sources = request("GET", "/crawler/sources").json()
    source_rows = sources.get("data", sources if isinstance(sources, list) else [])
    forbidden_fields = {"permission_basis", "permission_reference"}
    if any(forbidden_fields & set(item) for item in source_rows):
        raise AssertionError("Crawler source API still exposes removed permission fields")
    skyworth_source = next((item for item in source_rows if item.get("domain") == "www.skyworthusa.com"), None)
    if not skyworth_source:
        raise AssertionError(f"SKYWORTH source missing: {sources}")
    batches = request("GET", "/crawler/batches", params={"page": 1, "page_size": 100}).json()
    batch_rows = batches.get("data", [])
    completed_channels = {item["channel"] for item in batch_rows if item.get("status") == "completed"}
    required_completed = {"shopify", "walmart", "tiktok", "youtube"}
    if not required_completed.issubset(completed_channels):
        raise AssertionError(f"Missing completed live channels: {required_completed - completed_channels}")
    preview = request("POST", "/crawler/pipeline", json={
        "tenant_id": "demo",
        "source_id": skyworth_source["id"],
        "channel": "shopify",
        "entry_url": "https://www.skyworthusa.com/collections/all",
        "brand": "SKYWORTH",
        "ownership": "owned",
        "limit": 5,
        "dry_run": True,
    }).json()
    if not preview.get("dry_run"):
        raise AssertionError(preview)
    schedule = request("POST", "/skills/product-intelligence/execute", json={
        "action": "schedule_channel_collection",
        "params": {
            "tenant_id": "demo",
            "channel": "shopify",
            "entry_url": "https://www.skyworthusa.com/collections/all",
            "brand": "SKYWORTH",
            "ownership": "owned",
            "interval_minutes": 1440,
            "dry_run": True,
        },
    }).json()
    if not schedule.get("success") or not schedule.get("data", {}).get("dry_run"):
        raise AssertionError(schedule)
    products = request("GET", "/intelligence/products", params={"ownership": "owned", "page": 1, "page_size": 100}).json()
    skyworth_products = [item for item in products.get("data", []) if "skyworthusa.com" in str(item.get("source_url", ""))]
    if len(skyworth_products) < 18:
        raise AssertionError(f"Expected at least eighteen persisted SKYWORTH Shopify products: {products}")
    return {
        "channels": channel_ids,
        "source_fields": sorted(source_rows[0].keys()) if source_rows else [],
        "source_id": skyworth_source["id"],
        "completed_channels": sorted(completed_channels),
        "batch_total": batches.get("total", len(batch_rows)),
        "persisted_products": len(skyworth_products),
        "dry_run": True,
        "scheduled_dry_run": True,
    }


def verify_agent_report_projection() -> dict[str, Any]:
    suffix = uuid.uuid4().hex[:10]
    report_id = f"phase7-report-{suffix}"
    report = {
        "schema_version": "ecommerce_intelligence.v1.0",
        "report_id": report_id,
        "generated_at": "2026-08-20T00:00:00Z",
        "scope": {"analysis_type": "gap_analysis", "platforms": ["amazon"], "entity_ids": ["B0ABC123"], "competitor_ids": ["B0RIVAL123"]},
        "executive_summary": "Phase 7 verifies strict Agent report persistence and recommendation projection.",
        "overall_confidence": 0.9,
        "evidence": [{"evidence_id": "ev-1", "entity_id": "B0RIVAL123", "field_name": "threat_level", "value": "high", "source_type": "observed", "confidence": 0.9, "is_estimated": False, "data_quality_status": "valid"}],
        "analyses": [{"analysis_id": "analysis-1", "module": "competitor", "conclusion": "The competitor is a high-priority monitoring target.", "evidence_ids": ["ev-1"], "confidence": 0.9, "impact": "high"}],
        "recommendations": [{"recommendation_id": "rec-1", "priority": "P1", "function": "operations", "action_type": "monitor", "title": "Increase monitoring cadence", "action": "Review public evidence weekly.", "evidence_ids": ["ev-1"], "confidence": 0.9, "risk_level": "low", "approval_required": True, "automation_boundary": "human_review"}],
    }
    created = request("POST", "/intelligence/reports", json=report).json()
    try:
        detail = request("GET", f"/intelligence/reports/{report_id}").json()
        recommendations = request("GET", "/intelligence/recommendations", params={"report_id": report_id}).json()
        if detail["report_id"] != report_id or recommendations["total"] != 1:
            raise AssertionError({"detail": detail, "recommendations": recommendations})
        return {"report_id": created["report_id"], "schema_valid": True, "projected_recommendations": recommendations["total"]}
    finally:
        with sqlite3.connect(BUSINESS_DB) as connection:
            connection.execute("PRAGMA foreign_keys=ON")
            connection.execute("DELETE FROM agent_analysis_reports WHERE report_id=?", (report_id,))
            remaining = connection.execute(
                "SELECT COUNT(*) FROM agent_recommendations WHERE report_id=?", (report_id,)
            ).fetchone()[0]
            if remaining:
                raise AssertionError(f"recommendation cleanup failed for {report_id}")


def verify_task_scheduler_sse() -> dict[str, Any]:
    events: list[dict[str, Any]] = []
    connected = threading.Event()
    completed = threading.Event()
    stop = threading.Event()

    def listen() -> None:
        with httpx.stream("GET", f"{BASE}/events/stream", timeout=10) as response:
            response.raise_for_status()
            for line in response.iter_lines():
                if stop.is_set():
                    return
                if not line.startswith("data: "):
                    continue
                event = json.loads(line[6:])
                events.append(event)
                if event.get("type") == "connected":
                    connected.set()
                if event.get("type") == "task.updated" and event.get("status") == "completed":
                    completed.set()
                    return

    thread = threading.Thread(target=listen, daemon=True)
    thread.start()
    if not connected.wait(5):
        raise AssertionError("SSE did not connect")
    created = request("POST", "/tasks/", json={"task_type": "stats", "title": "Phase 7 SSE integration test", "skill_id": "task-scheduler", "params": {}, "priority": 2}).json()
    task_id = int(created["id"])
    try:
        dispatch = Dispatcher().run_once(max_tasks=1)
        if dispatch["completed"] != 1:
            raise AssertionError(dispatch)
        if not completed.wait(6):
            raise AssertionError(f"SSE did not receive completed event: {events}")
        detail = request("GET", f"/tasks/{task_id}").json()
        if detail["status"] != "completed":
            raise AssertionError(detail)
        return {"task_id": task_id, "dispatch": dispatch, "events": events}
    finally:
        stop.set()
        with sqlite3.connect(WORKSPACE_DB) as connection:
            connection.execute("DELETE FROM _task_queue WHERE id=? AND title='Phase 7 SSE integration test'", (task_id,))
            connection.execute("DELETE FROM _skill_data WHERE skill_id='task-scheduler' AND key=?", (f"event:{task_id}",))


def verify_components() -> dict[str, int]:
    state = json.loads((ROOT / "docs" / "STATE.json").read_text(encoding="utf-8"))
    components = state["components"]
    counts = {layer: sum(1 for value in values.values() if isinstance(value, bool) and value) for layer, values in components.items()}
    if counts != {"layer_a": 2, "layer_b": 3, "layer_c": 4, "layer_d": 9}:
        raise AssertionError(f"component tracking mismatch: {counts}")
    return counts


def main() -> None:
    started = time.perf_counter()
    result = {
        "all_skills": verify_all_skills(),
        "public_crawler": verify_public_crawler(),
        "skill_db_ui": verify_skill_db_ui(),
        "agent_report_projection": verify_agent_report_projection(),
        "task_scheduler_sse": verify_task_scheduler_sse(),
        "components": verify_components(),
    }
    result["duration_ms"] = int((time.perf_counter() - started) * 1000)
    result["status"] = "PASS"
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
