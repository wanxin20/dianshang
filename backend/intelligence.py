"""ecommerce_intelligence.v1.0 persistence and validation services."""

from __future__ import annotations

import json
import sqlite3
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator


ROOT = Path(__file__).resolve().parent.parent
BUSINESS_DB = ROOT / "data" / "commercepilot.db"
MIGRATIONS = (
    ROOT / "data" / "migrations" / "002_intelligence_contract.sql",
    ROOT / "data" / "migrations" / "003_intelligence_cleanup.sql",
    ROOT / "data" / "migrations" / "004_public_crawler.sql",
    ROOT / "data" / "migrations" / "005_channel_collection.sql",
)
REPORT_SCHEMA_PATH = ROOT / "资料" / "Agent分析输出Schema.json"
REMOVE_PERMISSION_MIGRATION = ROOT / "data" / "migrations" / "006_remove_permission_fields.sql"
SCHEMA_VERSION = "ecommerce_intelligence.v1.0"
SOURCE_TYPES = {"observed", "owned_api", "manual", "third_party_estimate", "agent_inferred"}
QUALITY_STATUSES = {"valid", "partial", "suspect", "missing", "conflict"}
SNAPSHOT_TYPES = {
    "competitor_listing", "competitor_price", "competitor_visual", "competitor_review", "competitor_market",
    "competitor_platform_kv", "owned_listing_price", "owned_funnel", "owned_marketing", "owned_profit",
    "owned_inventory_after_sales", "owned_content_live", "owned_platform_kv",
}
JSON_REPORT_COLUMNS = {
    "scope_json": "scope",
    "data_quality_summary_json": "data_quality_summary",
    "evidence_json": "evidence",
    "analyses_json": "analyses",
    "opportunities_json": "opportunities",
    "risks_json": "risks",
    "recommendations_json": "recommendations",
    "kpis_json": "kpis",
    "next_data_to_collect_json": "next_data_to_collect",
    "raw_json": "raw",
}


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def connect() -> sqlite3.Connection:
    connection = sqlite3.connect(BUSINESS_DB, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    connection.execute("PRAGMA busy_timeout=5000")
    return connection


def ensure_schema() -> None:
    with connect() as connection:
        for migration in MIGRATIONS:
            connection.executescript(migration.read_text(encoding="utf-8"))
        source_columns = {row[1] for row in connection.execute("PRAGMA table_info(crawler_sources)")}
        additions = {
            "entry_url": "TEXT",
            "brand_scope": "TEXT",
            "access_mode": "TEXT NOT NULL DEFAULT 'operator_controlled'",
            "entity_types_json": "TEXT NOT NULL DEFAULT '[]'",
            "discovery_limit": "INTEGER NOT NULL DEFAULT 20",
            "last_discovered_at": "TEXT",
        }
        for column, definition in additions.items():
            if column not in source_columns:
                connection.execute(f'ALTER TABLE crawler_sources ADD COLUMN "{column}" {definition}')
        source_columns = {row[1] for row in connection.execute("PRAGMA table_info(crawler_sources)")}
        if {"permission_basis", "permission_reference"} & source_columns:
            connection.commit()
            connection.executescript(REMOVE_PERMISSION_MIGRATION.read_text(encoding="utf-8"))


def _require(payload: dict[str, Any], *fields: str) -> None:
    missing = [field for field in fields if payload.get(field) in (None, "")]
    if missing:
        raise ValueError(f"missing required fields: {', '.join(missing)}")


def _governance(payload: dict[str, Any]) -> dict[str, Any]:
    schema_version = payload.get("schema_version", SCHEMA_VERSION)
    if schema_version != SCHEMA_VERSION:
        raise ValueError(f"schema_version must be {SCHEMA_VERSION}")
    source_type = payload.get("data_source_type", "manual")
    if source_type not in SOURCE_TYPES:
        raise ValueError(f"unsupported data_source_type: {source_type}")
    quality = payload.get("data_quality_status", "valid")
    if quality not in QUALITY_STATUSES:
        raise ValueError(f"unsupported data_quality_status: {quality}")
    confidence = float(payload.get("confidence", 1.0))
    if not 0 <= confidence <= 1:
        raise ValueError("confidence must be between 0 and 1")
    is_estimated = bool(payload.get("is_estimated", source_type in {"third_party_estimate", "agent_inferred"}))
    return {
        "schema_version": schema_version,
        "data_source_type": source_type,
        "data_quality_status": quality,
        "confidence": confidence,
        "is_estimated": 1 if is_estimated else 0,
        "collected_at": payload.get("collected_at") or now_iso(),
    }


PRODUCT_COLUMNS = [
    "record_id", "tenant_id", "ownership", "schema_version", "platform", "marketplace", "country_code", "currency",
    "entity_type", "entity_id", "parent_entity_id", "variant_id", "internal_sku", "seller_id", "brand", "category_l1",
    "category_l2", "category_l3", "product_name", "listing_title", "material", "fabric", "composition", "craft", "style",
    "occasion", "color", "size", "variant_count", "cost_of_goods", "source_url", "source_system", "collected_at",
    "data_source_type", "confidence", "is_estimated", "data_quality_status", "notes", "raw_json", "created_at", "updated_at",
]


def upsert_product(payload: dict[str, Any], *, tenant_id: str = "demo") -> dict[str, Any]:
    _require(payload, "ownership", "platform", "marketplace", "entity_id", "product_name")
    ownership = str(payload["ownership"])
    if ownership not in {"owned", "competitor"}:
        raise ValueError("ownership must be owned or competitor")
    governance = _governance(payload)
    timestamp = now_iso()
    record_id = payload.get("record_id")
    if not record_id:
        with connect() as connection:
            existing = connection.execute(
                """SELECT record_id FROM intelligence_products
                   WHERE tenant_id=? AND ownership=? AND platform=? AND marketplace=? AND entity_id=?
                     AND COALESCE(variant_id, '')=COALESCE(?, '')""",
                (
                    tenant_id, ownership, payload["platform"], payload["marketplace"],
                    payload["entity_id"], payload.get("variant_id"),
                ),
            ).fetchone()
        record_id = existing["record_id"] if existing else f"intel-{ownership}-{uuid.uuid4().hex[:16]}"
    record_id = str(record_id)
    row: dict[str, Any] = {column: payload.get(column) for column in PRODUCT_COLUMNS}
    row.update(governance)
    row.update({
        "record_id": record_id,
        "tenant_id": tenant_id,
        "ownership": ownership,
        "entity_type": payload.get("entity_type", "product"),
        "raw_json": json.dumps(payload, ensure_ascii=False),
        "created_at": payload.get("created_at") or timestamp,
        "updated_at": timestamp,
    })
    placeholders = ",".join("?" for _ in PRODUCT_COLUMNS)
    updates = ",".join(f'"{column}"=excluded."{column}"' for column in PRODUCT_COLUMNS if column not in {"record_id", "tenant_id", "created_at"})
    with connect() as connection:
        connection.execute(
            f'INSERT INTO intelligence_products ({",".join(PRODUCT_COLUMNS)}) VALUES ({placeholders}) '
            f'ON CONFLICT(record_id) DO UPDATE SET {updates}',
            [row.get(column) for column in PRODUCT_COLUMNS],
        )
        saved = connection.execute("SELECT * FROM intelligence_products WHERE record_id=? AND tenant_id=?", (record_id, tenant_id)).fetchone()
    return decode_product(saved)


def decode_product(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("product not found")
    item = dict(row)
    item["is_estimated"] = bool(item.get("is_estimated"))
    item["raw_json"] = json.loads(item.get("raw_json") or "{}")
    return item


def insert_snapshot(payload: dict[str, Any], *, tenant_id: str = "demo") -> dict[str, Any]:
    _require(payload, "ownership", "snapshot_type", "platform", "marketplace", "entity_id", "snapshot_at", "data")
    ownership = str(payload["ownership"])
    snapshot_type = str(payload["snapshot_type"])
    if ownership not in {"owned", "competitor"}:
        raise ValueError("ownership must be owned or competitor")
    if snapshot_type not in SNAPSHOT_TYPES:
        raise ValueError(f"unsupported snapshot_type: {snapshot_type}")
    if not snapshot_type.startswith(ownership):
        raise ValueError("snapshot_type must match ownership")
    if not isinstance(payload["data"], dict):
        raise ValueError("data must be an object")
    governance = _governance(payload)
    record_id = str(payload.get("record_id") or f"snapshot-{uuid.uuid4().hex[:20]}")
    created_at = now_iso()
    values = (
        record_id, tenant_id, ownership, snapshot_type, governance["schema_version"], payload["platform"], payload["marketplace"],
        payload["entity_id"], payload.get("variant_id"), payload["snapshot_at"], payload.get("currency"),
        json.dumps(payload["data"], ensure_ascii=False), payload.get("source_url"), payload.get("source_system"),
        payload.get("raw_source_ref"), governance["collected_at"], governance["data_source_type"], governance["confidence"],
        governance["is_estimated"], governance["data_quality_status"], created_at,
    )
    with connect() as connection:
        connection.execute(
            """INSERT INTO intelligence_snapshots (
              record_id,tenant_id,ownership,snapshot_type,schema_version,platform,marketplace,entity_id,variant_id,snapshot_at,
              currency,data_json,source_url,source_system,raw_source_ref,collected_at,data_source_type,confidence,is_estimated,
              data_quality_status,created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
            values,
        )
        saved = connection.execute("SELECT * FROM intelligence_snapshots WHERE record_id=? AND tenant_id=?", (record_id, tenant_id)).fetchone()
    return decode_snapshot(saved)


def decode_snapshot(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("snapshot not found")
    item = dict(row)
    data = json.loads(item.pop("data_json") or "{}")
    item["data"] = data
    item.update(data)
    item["is_estimated"] = bool(item.get("is_estimated"))
    return item


def report_schema() -> dict[str, Any]:
    return json.loads(REPORT_SCHEMA_PATH.read_text(encoding="utf-8"))


def validate_report(report: dict[str, Any]) -> None:
    errors = sorted(Draft202012Validator(report_schema()).iter_errors(report), key=lambda error: list(error.path))
    if errors:
        details = "; ".join(f"{'.'.join(map(str, error.path)) or '$'}: {error.message}" for error in errors[:8])
        raise ValueError(f"Agent report schema validation failed: {details}")
    evidence_ids = [str(item["evidence_id"]) for item in report.get("evidence", [])]
    if len(evidence_ids) != len(set(evidence_ids)):
        raise ValueError("evidence_id values must be unique")
    available = set(evidence_ids)
    dangling: set[str] = set()
    for collection in ("analyses", "opportunities", "recommendations"):
        for item in report.get(collection, []):
            dangling.update(str(value) for value in item.get("evidence_ids", []) if str(value) not in available)
    if dangling:
        raise ValueError(f"dangling evidence_ids: {', '.join(sorted(dangling))}")


def save_report(report: dict[str, Any], *, tenant_id: str = "demo") -> dict[str, Any]:
    validate_report(report)
    timestamp = now_iso()
    report_id = str(report["report_id"])
    scope = report["scope"]
    values = (
        report_id, tenant_id, report["schema_version"], report["generated_at"], scope["analysis_type"], report["executive_summary"],
        report.get("overall_confidence"), json.dumps(scope, ensure_ascii=False),
        json.dumps(report.get("data_quality_summary", {}), ensure_ascii=False), json.dumps(report.get("evidence", []), ensure_ascii=False),
        json.dumps(report["analyses"], ensure_ascii=False), json.dumps(report.get("opportunities", []), ensure_ascii=False),
        json.dumps(report.get("risks", []), ensure_ascii=False), json.dumps(report["recommendations"], ensure_ascii=False),
        json.dumps(report.get("kpis", []), ensure_ascii=False), json.dumps(report.get("next_data_to_collect", []), ensure_ascii=False),
        json.dumps(report, ensure_ascii=False), timestamp, timestamp,
    )
    with connect() as connection:
        connection.execute(
            """INSERT INTO agent_analysis_reports (
              report_id,tenant_id,schema_version,generated_at,analysis_type,executive_summary,overall_confidence,scope_json,
              data_quality_summary_json,evidence_json,analyses_json,opportunities_json,risks_json,recommendations_json,kpis_json,
              next_data_to_collect_json,raw_json,created_at,updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            ON CONFLICT(report_id) DO UPDATE SET
              generated_at=excluded.generated_at,analysis_type=excluded.analysis_type,executive_summary=excluded.executive_summary,
              overall_confidence=excluded.overall_confidence,scope_json=excluded.scope_json,
              data_quality_summary_json=excluded.data_quality_summary_json,evidence_json=excluded.evidence_json,
              analyses_json=excluded.analyses_json,opportunities_json=excluded.opportunities_json,risks_json=excluded.risks_json,
              recommendations_json=excluded.recommendations_json,kpis_json=excluded.kpis_json,
              next_data_to_collect_json=excluded.next_data_to_collect_json,raw_json=excluded.raw_json,updated_at=excluded.updated_at""",
            values,
        )
        connection.execute("DELETE FROM agent_recommendations WHERE report_id=? AND tenant_id=?", (report_id, tenant_id))
        for recommendation in report["recommendations"]:
            recommendation_id = str(recommendation["recommendation_id"])
            connection.execute(
                """INSERT INTO agent_recommendations (
                  id,tenant_id,report_id,recommendation_id,priority,function,action_type,title,action,evidence_ids_json,
                  expected_impact_json,confidence,risk_level,approval_required,automation_boundary,owner_role,dependencies_json,
                  experiment_json,status,created_at,updated_at
                ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    f"{report_id}:{recommendation_id}", tenant_id, report_id, recommendation_id, recommendation["priority"],
                    recommendation["function"], recommendation["action_type"], recommendation["title"], recommendation["action"],
                    json.dumps(recommendation["evidence_ids"], ensure_ascii=False),
                    json.dumps(recommendation.get("expected_impact"), ensure_ascii=False) if recommendation.get("expected_impact") is not None else None,
                    recommendation["confidence"], recommendation["risk_level"], 1 if recommendation["approval_required"] else 0,
                    recommendation["automation_boundary"], recommendation.get("owner_role"),
                    json.dumps(recommendation.get("dependencies", []), ensure_ascii=False),
                    json.dumps(recommendation.get("experiment"), ensure_ascii=False) if recommendation.get("experiment") is not None else None,
                    "pending", timestamp, timestamp,
                ),
            )
        saved = connection.execute("SELECT * FROM agent_analysis_reports WHERE report_id=? AND tenant_id=?", (report_id, tenant_id)).fetchone()
    return decode_report(saved)


def decode_report(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("report not found")
    item = dict(row)
    raw = json.loads(item["raw_json"])
    raw["created_at"] = item["created_at"]
    raw["updated_at"] = item["updated_at"]
    return raw


def summary(tenant_id: str = "demo") -> dict[str, Any]:
    with connect() as connection:
        owned = int(connection.execute("SELECT COUNT(*) FROM intelligence_products WHERE tenant_id=? AND ownership='owned'", (tenant_id,)).fetchone()[0])
        competitors = int(connection.execute("SELECT COUNT(*) FROM intelligence_products WHERE tenant_id=? AND ownership='competitor'", (tenant_id,)).fetchone()[0])
        snapshots = int(connection.execute("SELECT COUNT(*) FROM intelligence_snapshots WHERE tenant_id=?", (tenant_id,)).fetchone()[0])
        reports = int(connection.execute("SELECT COUNT(*) FROM agent_analysis_reports WHERE tenant_id=?", (tenant_id,)).fetchone()[0])
        pending = int(connection.execute("SELECT COUNT(*) FROM agent_recommendations WHERE tenant_id=? AND status='pending'", (tenant_id,)).fetchone()[0])
        high_risk = int(connection.execute("SELECT COUNT(*) FROM agent_recommendations WHERE tenant_id=? AND status='pending' AND risk_level IN ('high','critical')", (tenant_id,)).fetchone()[0])
        quality_rows = connection.execute("SELECT data_quality_status, COUNT(*) count FROM intelligence_snapshots WHERE tenant_id=? GROUP BY data_quality_status", (tenant_id,)).fetchall()
    return {
        "schema_version": SCHEMA_VERSION,
        "owned_products": owned,
        "competitors": competitors,
        "snapshots": snapshots,
        "reports": reports,
        "pending_recommendations": pending,
        "high_risk_recommendations": high_risk,
        "quality": {row["data_quality_status"]: int(row["count"]) for row in quality_rows},
    }


ensure_schema()
