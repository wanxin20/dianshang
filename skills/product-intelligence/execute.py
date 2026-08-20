"""Programmatic entry point for product-intelligence."""

import json
from pathlib import Path
import sys

SKILLS_DIR = Path(__file__).resolve().parent.parent
if str(SKILLS_DIR) not in sys.path:
    sys.path.insert(0, str(SKILLS_DIR))
BACKEND_DIR = Path(__file__).resolve().parents[2] / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from runtime import execute_skill, legacy_request
from crawler import collect_channel_batch, collect_product_page, discover_channel, list_channels
from intelligence import connect as intelligence_connect
from intelligence import insert_snapshot, save_report, upsert_product, validate_report
from task_queue import TaskQueue

SKILL_DIR = Path(__file__).resolve().parent


def _preview_or_request(params: dict, method: str, path: str, body: dict) -> dict:
    if params.get("dry_run", False):
        return {"dry_run": True, "request": {"method": method, "path": path, "body": body}}
    return legacy_request(method, path, body=body)


def import_snapshot(params: dict) -> dict:
    body = {
        "tenantId": params["tenant_id"],
        "platform": params["platform"],
        "url": params["url"],
        "ownership": params["ownership"],
        "title": params["title"],
        "brand": params.get("brand"),
        "currency": params.get("currency"),
        "price": params.get("price"),
        "metrics": params.get("metrics", []),
    }
    return _preview_or_request(params, "POST", "/api/products/import", body)


def collect_product(params: dict) -> dict:
    return collect_product_page(params)


def discover_channel_action(params: dict) -> dict:
    return discover_channel(params)


def collect_channel_batch_action(params: dict) -> dict:
    return collect_channel_batch(params)


def list_channels_action(_params: dict) -> dict:
    return list_channels()


def schedule_collection(params: dict) -> dict:
    from datetime import datetime, timedelta, timezone

    interval_minutes = int(params["interval_minutes"])
    collect_params = {key: value for key, value in params.items() if key not in {"interval_minutes", "dry_run"}}
    collect_params["_recurrence"] = {"interval_minutes": interval_minutes}
    scheduled_at = (datetime.now(timezone.utc) + timedelta(minutes=interval_minutes)).isoformat()
    if params.get("dry_run", False):
        return {"dry_run": True, "scheduled_at": scheduled_at, "params": collect_params}
    task_id = TaskQueue().create(
        skill_id="product-intelligence",
        task_type="collect_product",
        title=f"周期采集 · {params['url']}",
        params=collect_params,
        scheduled_at=scheduled_at,
        max_retries=int(params.get("max_attempts", 3)),
    )
    return {"task_id": task_id, "scheduled_at": scheduled_at, "interval_minutes": interval_minutes}


def schedule_channel_collection(params: dict) -> dict:
    from datetime import datetime, timedelta, timezone

    interval_minutes = int(params["interval_minutes"])
    collect_params = {key: value for key, value in params.items() if key not in {"interval_minutes", "dry_run"}}
    collect_params["_recurrence"] = {"interval_minutes": interval_minutes}
    scheduled_at = (datetime.now(timezone.utc) + timedelta(minutes=interval_minutes)).isoformat()
    if params.get("dry_run", False):
        return {"dry_run": True, "scheduled_at": scheduled_at, "params": collect_params}
    task_id = TaskQueue().create(
        skill_id="product-intelligence", task_type="collect_channel_batch",
        title=f"周期渠道采集 · {params['channel']} · {params.get('brand') or params['entry_url']}",
        params=collect_params, scheduled_at=scheduled_at, max_retries=int(params.get("max_attempts", 3)),
    )
    return {"task_id": task_id, "scheduled_at": scheduled_at, "interval_minutes": interval_minutes}


def _require_record(record: dict, fields: tuple[str, ...]) -> None:
    missing = [field for field in fields if record.get(field) in (None, "")]
    if missing:
        raise ValueError(f"missing required fields: {', '.join(missing)}")


def ingest_contract_product(params: dict) -> dict:
    product = dict(params["product"])
    _require_record(product, ("ownership", "platform", "marketplace", "entity_id", "product_name"))
    if params.get("dry_run", False):
        return {"dry_run": True, "product": product, "schema_version": "ecommerce_intelligence.v1.0"}
    return {"product": upsert_product(product, tenant_id=params["tenant_id"])}


def ingest_contract_snapshot(params: dict) -> dict:
    snapshot = dict(params["snapshot"])
    _require_record(snapshot, ("ownership", "snapshot_type", "platform", "marketplace", "entity_id", "snapshot_at", "data"))
    if params.get("dry_run", False):
        return {"dry_run": True, "snapshot": snapshot, "schema_version": "ecommerce_intelligence.v1.0"}
    return {"snapshot": insert_snapshot(snapshot, tenant_id=params["tenant_id"])}


def save_analysis_report(params: dict) -> dict:
    report = dict(params["report"])
    validate_report(report)
    if params.get("dry_run", False):
        return {"dry_run": True, "report": report, "validated": True}
    return {"report": save_report(report, tenant_id=params["tenant_id"]), "validated": True}


def prepare_analyze_portfolio(params: dict) -> dict:
    """Preload a bounded tenant-scoped context so the CLI never explores the DB."""
    platforms = [str(value) for value in params.get("platforms", [])]
    entity_ids = [str(value) for value in [*params.get("entity_ids", []), *params.get("competitor_ids", [])]]
    product_clauses = ["tenant_id=?"]
    snapshot_clauses = ["tenant_id=?"]
    product_values: list[object] = [params["tenant_id"]]
    snapshot_values: list[object] = [params["tenant_id"]]
    if platforms:
        placeholders = ",".join("?" for _ in platforms)
        product_clauses.append(f"platform IN ({placeholders})")
        snapshot_clauses.append(f"platform IN ({placeholders})")
        product_values.extend(platforms)
        snapshot_values.extend(platforms)
    if entity_ids:
        placeholders = ",".join("?" for _ in entity_ids)
        product_clauses.append(f"entity_id IN ({placeholders})")
        snapshot_clauses.append(f"entity_id IN ({placeholders})")
        product_values.extend(entity_ids)
        snapshot_values.extend(entity_ids)
    with intelligence_connect() as connection:
        products = connection.execute(
            f"""SELECT ownership,platform,marketplace,currency,entity_id,variant_id,internal_sku,brand,category_l1,
                       category_l2,category_l3,product_name,listing_title,material,fabric,composition,craft,style,occasion,
                       color,size,variant_count,cost_of_goods,source_url,source_system,collected_at,data_source_type,
                       confidence,is_estimated,data_quality_status
                FROM intelligence_products WHERE {' AND '.join(product_clauses)} ORDER BY updated_at DESC LIMIT 20""",
            product_values,
        ).fetchall()
        snapshot_rows = connection.execute(
            f"""SELECT ownership,snapshot_type,platform,marketplace,entity_id,variant_id,snapshot_at,currency,data_json,
                       source_url,source_system,collected_at,data_source_type,confidence,is_estimated,data_quality_status
                FROM intelligence_snapshots WHERE {' AND '.join(snapshot_clauses)} ORDER BY snapshot_at DESC LIMIT 40""",
            snapshot_values,
        ).fetchall()
    snapshots = []
    for row in snapshot_rows:
        item = dict(row)
        item["data"] = json.loads(item.pop("data_json") or "{}")
        item["is_estimated"] = bool(item["is_estimated"])
        snapshots.append(item)
    prepared = dict(params)
    prepared["_preloaded_context"] = {
        "schema_version": "ecommerce_intelligence.v1.0",
        "products": [{**dict(row), "is_estimated": bool(row["is_estimated"])} for row in products],
        "snapshots": snapshots,
        "record_counts": {"products": len(products), "snapshots": len(snapshots)},
        "rules": [
            "Do not infer unavailable competitor CTR/CVR/ROAS.",
            "Every evidence_id referenced by analyses or recommendations must exist in evidence.",
            "Pricing, budget, inventory and delisting actions require human approval.",
        ],
    }
    return prepared


def execute(params: dict) -> dict:
    return execute_skill(
        SKILL_DIR,
        params,
        {
            "import_snapshot": import_snapshot,
            "collect_product": collect_product,
            "schedule_collection": schedule_collection,
            "list_channels": list_channels_action,
            "discover_channel": discover_channel_action,
            "collect_channel_batch": collect_channel_batch_action,
            "schedule_channel_collection": schedule_channel_collection,
            "ingest_contract_product": ingest_contract_product,
            "ingest_contract_snapshot": ingest_contract_snapshot,
            "save_analysis_report": save_analysis_report,
            "prepare:analyze_portfolio": prepare_analyze_portfolio,
        },
    )
