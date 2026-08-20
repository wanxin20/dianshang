"""CommercePilot FastAPI gateway for UI, Skills, tasks, logs and business data."""

from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import sqlite3
import subprocess
import urllib.error
import urllib.request
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from logger import get_stats as get_log_stats
from logger import query_logs
from intelligence import (
    connect as intelligence_connect,
    decode_product,
    decode_report,
    decode_snapshot,
    insert_snapshot,
    save_report,
    summary as intelligence_summary,
    upsert_product,
)
from crawler import (
    collect_channel_batch,
    collect_product_page,
    delete_source,
    discover_channel,
    list_batch_items,
    list_batches,
    list_channels,
    list_runs,
    list_sources,
    probe_operator_browser,
    run_channel_pipeline,
    save_source,
)

ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_DB = ROOT / "data" / "workspace.db"
BUSINESS_DB = ROOT / "data" / "commercepilot.db"
SKILLS_DIR = ROOT / "skills"
LEGACY_URL = os.environ.get("COMMERCEPILOT_LEGACY_URL", "http://127.0.0.1:3210").rstrip("/")

BUSINESS_TABLES = {
    "products", "metric_observations", "collection_jobs", "connections", "sync_jobs",
    "platform_records", "publish_jobs", "knowledge_documents", "conversations", "messages", "audit_logs",
    "intelligence_products", "intelligence_snapshots", "agent_analysis_reports", "agent_recommendations",
    "crawler_sources", "crawler_runs", "crawler_batches", "crawler_items",
}
JSON_COLUMNS = {
    "raw_json", "config_json", "resources_json", "cursor_json", "counts_json", "summary_json", "media_json", "tags_json",
    "data_json", "scope_json", "data_quality_summary_json", "evidence_json", "analyses_json", "opportunities_json", "risks_json",
    "recommendations_json", "kpis_json", "next_data_to_collect_json", "evidence_ids_json", "expected_impact_json",
    "dependencies_json", "experiment_json",
    "entity_types_json", "parsed_json",
}
SENSITIVE_COLUMNS = {"secrets_enc", "state_hash"}

app = FastAPI(title="CommercePilot API", version="0.3.0", description="AI Native commerce operations gateway")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def db(path: Path) -> sqlite3.Connection:
    connection = sqlite3.connect(path, timeout=10)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA journal_mode=WAL")
    connection.execute("PRAGMA busy_timeout=5000")
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def parse_json(value: Any) -> Any:
    if not isinstance(value, str):
        return value
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return value


def normalize_business_row(table: str, row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    item = dict(row)
    for key in list(item):
        if key in SENSITIVE_COLUMNS:
            item.pop(key, None)
        elif key in JSON_COLUMNS:
            item[key] = parse_json(item[key])
    if table == "connections":
        item["name"] = item.get("display_name")
        item["auth_type"] = "oauth2" if item.get("adapter") in {"meta", "linkedin"} else item.get("adapter")
    if table == "sync_jobs":
        resources = item.get("resources_json")
        item["resources"] = ", ".join(resources) if isinstance(resources, list) else resources
        counts = item.get("counts_json")
        if isinstance(counts, dict):
            item["records_read"] = counts.get("read", counts.get("fetched", 0))
            item["records_written"] = counts.get("written", counts.get("upserted", 0))
    if table == "intelligence_products":
        item["id"] = item.get("record_id")
        item["title"] = item.get("product_name")
        item["is_estimated"] = bool(item.get("is_estimated"))
    if table == "intelligence_snapshots":
        item["id"] = item.get("record_id")
        data = item.get("data_json")
        if isinstance(data, dict):
            item["data"] = data
            item.update(data)
        item["is_estimated"] = bool(item.get("is_estimated"))
    if table == "agent_analysis_reports":
        item["id"] = item.get("report_id")
    if table == "agent_recommendations":
        item["approval_required"] = bool(item.get("approval_required"))
    return item


def table_columns(connection: sqlite3.Connection, table: str) -> dict[str, dict[str, Any]]:
    return {row[1]: {"type": row[2], "notnull": bool(row[3]), "default": row[4], "pk": bool(row[5])} for row in connection.execute(f'PRAGMA table_info("{table}")')}


def checked_table(table: str) -> str:
    if table not in BUSINESS_TABLES:
        raise HTTPException(status_code=404, detail=f"Table '{table}' is not exposed")
    return table


def legacy_request(method: str, path: str, body: dict[str, Any] | None = None) -> Any:
    headers = {"Accept": "application/json", "Content-Type": "application/json; charset=utf-8"}
    if key := os.environ.get("ADMIN_API_KEY"):
        headers["x-api-key"] = key
    payload = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    request = urllib.request.Request(f"{LEGACY_URL}{path}", data=payload, method=method, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")
        raise HTTPException(status_code=error.code, detail=parse_json(detail)) from error
    except urllib.error.URLError as error:
        raise HTTPException(status_code=503, detail=f"Legacy commerce service unavailable: {error.reason}") from error


def skill_contracts() -> dict[str, dict[str, Any]]:
    registry: dict[str, dict[str, Any]] = {}
    for path in SKILLS_DIR.glob("*/contract.json"):
        try:
            contract = json.loads(path.read_text(encoding="utf-8"))
            skill_id = contract["skill_id"]
            contract["_path"] = str(path)
            registry[skill_id] = contract
        except (OSError, KeyError, json.JSONDecodeError):
            continue
    return registry


def normalize_skill(contract: dict[str, Any]) -> dict[str, Any]:
    actions = contract.get("actions", [])
    modes = sorted({action.get("mode", "realtime") for action in actions})
    return {
        "id": contract["skill_id"],
        "skill_id": contract["skill_id"],
        "name": contract.get("name", contract["skill_id"]),
        "description": contract.get("description", ""),
        "version": contract.get("version", "1.0.0"),
        "status": "active",
        "tables": contract.get("tables", []),
        "execution_modes": modes,
        "actions": actions,
        "timeout_seconds": max([int(action.get("timeout_seconds", 0)) for action in actions] or [60]),
        "usage_guide": contract.get("usage_guide", "可从业务页面或能力目录触发。"),
    }


def execute_skill(skill_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    skill_dir = SKILLS_DIR / skill_id
    execute_path = skill_dir / "execute.py"
    if not execute_path.exists():
        raise HTTPException(status_code=404, detail=f"Skill '{skill_id}' not found")
    module_name = f"commercepilot_skill_{skill_id.replace('-', '_')}_{uuid.uuid4().hex[:8]}"
    spec = importlib.util.spec_from_file_location(module_name, execute_path)
    if spec is None or spec.loader is None:
        raise HTTPException(status_code=500, detail="Skill module cannot be loaded")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.execute(payload)


class SkillRequest(BaseModel):
    action: str
    params: dict[str, Any] = Field(default_factory=dict)


class TaskRequest(BaseModel):
    task_type: str
    title: str
    skill_id: str
    params: dict[str, Any] = Field(default_factory=dict)
    priority: int = Field(default=0, ge=0, le=2)
    scheduled_at: str | None = None
    max_retries: int = Field(default=3, ge=1, le=10)


def decode_task(row: sqlite3.Row) -> dict[str, Any]:
    item = dict(row)
    item["params"] = parse_json(item.get("params")) or {}
    item["result"] = parse_json(item.get("result"))
    return item


@app.get("/api/v1/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "service": "commercepilot-gateway",
        "time": datetime.now(timezone.utc).isoformat(),
        "public_crawler": {
            "engines": ["crawlee-cheerio", "crawlee-playwright"],
            "robots_policy": "fail_closed_or_operator_recorded",
            "channels": 10,
            "access_mode": "operator_controlled",
            "headed_browser": True,
            "operator_browser": probe_operator_browser(),
        },
    }


@app.get("/api/v1/overview")
def overview() -> dict[str, Any]:
    with db(BUSINESS_DB) as business, db(WORKSPACE_DB) as workspace:
        products = int(business.execute("SELECT COUNT(*) FROM products WHERE tenant_id='demo'").fetchone()[0])
        sources = int(business.execute("SELECT COUNT(*) FROM crawler_sources WHERE tenant_id='demo' AND enabled=1").fetchone()[0])
        support_today = int(business.execute("SELECT COUNT(*) FROM conversations WHERE tenant_id='demo' AND date(created_at)=date('now')").fetchone()[0])
        pending = int(workspace.execute("SELECT COUNT(*) FROM _task_queue WHERE status IN ('pending','running')").fetchone()[0])
        channel_rows = business.execute(
            """SELECT id,platform,name,last_status,domain,updated_at FROM crawler_sources
               WHERE tenant_id='demo' ORDER BY updated_at DESC LIMIT 5"""
        ).fetchall()
        trend_rows = workspace.execute("SELECT date(started_at) day, COUNT(*) count FROM _execution_log WHERE started_at >= datetime('now','-6 days') GROUP BY date(started_at)").fetchall()
    counts = {row["day"]: int(row["count"]) for row in trend_rows}
    trend = []
    for offset in range(6, -1, -1):
        day = datetime.now() - timedelta(days=offset)
        trend.append({"label": day.strftime("%m/%d"), "value": counts.get(day.strftime("%Y-%m-%d"), 0)})
    channels = [
        {
            "name": row["name"],
            "status": row["last_status"],
            "detail": f"{row['platform']} · {row['domain']}",
            "progress": 100 if row["last_status"] in {"configured", "completed"} else 40,
        }
        for row in channel_rows
    ]
    intelligence = intelligence_summary("demo")
    return {
        "metrics": {
            "products": products,
            "owned_products": intelligence["owned_products"],
            "competitors": intelligence["competitors"],
            "analysis_reports": intelligence["reports"],
            "pending_recommendations": intelligence["pending_recommendations"],
            "high_risk_recommendations": intelligence["high_risk_recommendations"],
            "connections": sources,
            "pending_tasks": pending,
            "support_today": support_today,
            "sync_rate": "100%" if sources else "0%",
        },
        "trend": trend,
        "channels": channels,
        "recent_tasks": [],
        "intelligence": intelligence,
    }


def pagination(request: Request, *, maximum: int = 200) -> tuple[int, int]:
    page = max(1, int(request.query_params.get("page", request.query_params.get("current", "1"))))
    page_size = min(maximum, max(1, int(request.query_params.get("page_size", request.query_params.get("pageSize", "20")))))
    return page, page_size


@app.get("/api/v1/crawler/sources")
def get_crawler_sources(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    return list_sources(tenant_id="demo", page=page, page_size=page_size)


@app.get("/api/v1/crawler/channels")
def get_crawler_channels() -> dict[str, Any]:
    return list_channels()


@app.get("/api/v1/crawler/browser")
def get_operator_browser() -> dict[str, Any]:
    return probe_operator_browser()


@app.post("/api/v1/crawler/sources", status_code=201)
def create_crawler_source(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return save_source(payload, tenant_id="demo")
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.delete("/api/v1/crawler/sources/{source_id}", status_code=204)
def remove_crawler_source(source_id: str) -> None:
    try:
        delete_source(source_id, tenant_id="demo")
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.get("/api/v1/crawler/runs")
def get_crawler_runs(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    return list_runs(tenant_id="demo", page=page, page_size=page_size)


@app.get("/api/v1/crawler/batches")
def get_crawler_batches(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    return list_batches(tenant_id="demo", page=page, page_size=page_size, channel=request.query_params.get("channel"))


@app.get("/api/v1/crawler/batches/{batch_id}/items")
def get_crawler_batch_items(batch_id: str, request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    try:
        return list_batch_items(batch_id, tenant_id="demo", page=page, page_size=page_size)
    except ValueError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


@app.post("/api/v1/crawler/discover", status_code=201)
async def run_channel_discovery(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(discover_channel, {**payload, "tenant_id": "demo"})
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (RuntimeError, subprocess.SubprocessError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.post("/api/v1/crawler/batch", status_code=201)
async def run_channel_batch(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(collect_channel_batch, {**payload, "tenant_id": "demo"})
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (RuntimeError, subprocess.SubprocessError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.post("/api/v1/crawler/pipeline", status_code=201)
async def run_full_channel_pipeline(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(run_channel_pipeline, {**payload, "tenant_id": "demo"})
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (RuntimeError, subprocess.SubprocessError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.post("/api/v1/crawler/collect", status_code=201)
async def run_public_collection(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        payload = {**payload, "tenant_id": "demo"}
        return await asyncio.to_thread(collect_product_page, payload)
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
    except (RuntimeError, subprocess.SubprocessError) as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


@app.get("/api/v1/intelligence/summary")
def get_intelligence_summary() -> dict[str, Any]:
    return intelligence_summary("demo")


@app.get("/api/v1/intelligence/products")
def list_intelligence_products(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    clauses = ["tenant_id=?"]
    values: list[Any] = ["demo"]
    for column in ("ownership", "platform", "marketplace", "data_quality_status"):
        if value := request.query_params.get(column):
            clauses.append(f'"{column}"=?')
            values.append(value)
    if keyword := request.query_params.get("keyword") or request.query_params.get("product_name"):
        clauses.append("(product_name LIKE ? OR listing_title LIKE ? OR brand LIKE ? OR internal_sku LIKE ?)")
        values.extend([f"%{keyword}%"] * 4)
    where = " AND ".join(clauses)
    with intelligence_connect() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM intelligence_products WHERE {where}", values).fetchone()[0])
        rows = connection.execute(
            f"SELECT * FROM intelligence_products WHERE {where} ORDER BY updated_at DESC LIMIT ? OFFSET ?",
            [*values, page_size, (page - 1) * page_size],
        ).fetchall()
    return {"data": [decode_product(row) for row in rows], "total": total, "page": page, "page_size": page_size}


@app.post("/api/v1/intelligence/products", status_code=201)
def create_intelligence_product(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return upsert_product(payload, tenant_id="demo")
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.delete("/api/v1/intelligence/products/{record_id}", status_code=204)
def delete_intelligence_product(record_id: str) -> None:
    with intelligence_connect() as connection:
        cursor = connection.execute("DELETE FROM intelligence_products WHERE record_id=? AND tenant_id=?", (record_id, "demo"))
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Product not found")


@app.get("/api/v1/intelligence/snapshots")
def list_intelligence_snapshots(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    clauses = ["tenant_id=?"]
    values: list[Any] = ["demo"]
    for column in ("ownership", "snapshot_type", "platform", "marketplace", "entity_id", "data_quality_status"):
        if value := request.query_params.get(column):
            clauses.append(f'"{column}"=?')
            values.append(value)
    where = " AND ".join(clauses)
    with intelligence_connect() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM intelligence_snapshots WHERE {where}", values).fetchone()[0])
        rows = connection.execute(
            f"SELECT * FROM intelligence_snapshots WHERE {where} ORDER BY snapshot_at DESC LIMIT ? OFFSET ?",
            [*values, page_size, (page - 1) * page_size],
        ).fetchall()
    return {"data": [decode_snapshot(row) for row in rows], "total": total, "page": page, "page_size": page_size}


@app.post("/api/v1/intelligence/snapshots", status_code=201)
def create_intelligence_snapshot(payload: dict[str, Any]) -> dict[str, Any]:
    try:
        return insert_snapshot(payload, tenant_id="demo")
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/api/v1/intelligence/reports")
def list_intelligence_reports(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    clauses = ["tenant_id=?"]
    values: list[Any] = ["demo"]
    if analysis_type := request.query_params.get("analysis_type"):
        clauses.append("analysis_type=?")
        values.append(analysis_type)
    where = " AND ".join(clauses)
    with intelligence_connect() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM agent_analysis_reports WHERE {where}", values).fetchone()[0])
        rows = connection.execute(
            f"""SELECT report_id,schema_version,generated_at,analysis_type,executive_summary,overall_confidence,
                       data_quality_summary_json,created_at,updated_at
                FROM agent_analysis_reports WHERE {where} ORDER BY generated_at DESC LIMIT ? OFFSET ?""",
            [*values, page_size, (page - 1) * page_size],
        ).fetchall()
    data = []
    for row in rows:
        item = dict(row)
        item["id"] = item["report_id"]
        item["data_quality_summary"] = parse_json(item.pop("data_quality_summary_json"))
        data.append(item)
    return {"data": data, "total": total, "page": page, "page_size": page_size}


@app.post("/api/v1/intelligence/reports", status_code=201)
def create_intelligence_report(payload: dict[str, Any]) -> dict[str, Any]:
    report = payload.get("report") if isinstance(payload.get("report"), dict) else payload
    try:
        return save_report(report, tenant_id="demo")
    except (ValueError, sqlite3.IntegrityError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error


@app.get("/api/v1/intelligence/reports/{report_id}")
def get_intelligence_report(report_id: str) -> dict[str, Any]:
    with intelligence_connect() as connection:
        row = connection.execute("SELECT * FROM agent_analysis_reports WHERE report_id=? AND tenant_id=?", (report_id, "demo")).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found")
    return decode_report(row)


@app.get("/api/v1/intelligence/recommendations")
def list_intelligence_recommendations(request: Request) -> dict[str, Any]:
    page, page_size = pagination(request)
    clauses = ["tenant_id=?"]
    values: list[Any] = ["demo"]
    for column in ("priority", "function", "risk_level", "automation_boundary", "status", "report_id"):
        if value := request.query_params.get(column):
            clauses.append(f'"{column}"=?')
            values.append(value)
    where = " AND ".join(clauses)
    with intelligence_connect() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM agent_recommendations WHERE {where}", values).fetchone()[0])
        rows = connection.execute(
            f"SELECT * FROM agent_recommendations WHERE {where} ORDER BY priority, created_at DESC LIMIT ? OFFSET ?",
            [*values, page_size, (page - 1) * page_size],
        ).fetchall()
    return {"data": [normalize_business_row("agent_recommendations", row) for row in rows], "total": total, "page": page, "page_size": page_size}


@app.get("/api/v1/skills/")
def list_skills() -> dict[str, Any]:
    return {"skills": [normalize_skill(contract) for contract in skill_contracts().values()]}


@app.get("/api/v1/skills/{skill_id}")
def get_skill(skill_id: str) -> dict[str, Any]:
    contract = skill_contracts().get(skill_id)
    if not contract:
        raise HTTPException(status_code=404, detail="Skill not found")
    return normalize_skill(contract)


@app.post("/api/v1/skills/{skill_id}/execute")
def run_skill(skill_id: str, request: SkillRequest) -> dict[str, Any]:
    return execute_skill(skill_id, request.model_dump())


@app.get("/api/v1/tasks/stats")
def task_stats() -> dict[str, int]:
    with db(WORKSPACE_DB) as connection:
        rows = connection.execute("SELECT status, COUNT(*) count FROM _task_queue GROUP BY status").fetchall()
    return {row["status"]: int(row["count"]) for row in rows}


@app.get("/api/v1/tasks/")
def list_tasks(request: Request) -> dict[str, Any]:
    params = dict(request.query_params)
    page = max(1, int(params.get("page", params.get("current", 1))))
    page_size = min(100, max(1, int(params.get("page_size", params.get("pageSize", 20)))))
    clauses: list[str] = []
    values: list[Any] = []
    for column in ("skill_id", "status", "task_type"):
        if params.get(column):
            clauses.append(f"{column} = ?")
            values.append(params[column])
    if params.get("title"):
        clauses.append("title LIKE ?")
        values.append(f"%{params['title']}%")
    where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    with db(WORKSPACE_DB) as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM _task_queue {where}", values).fetchone()[0])
        rows = connection.execute(f"SELECT * FROM _task_queue {where} ORDER BY priority DESC, created_at DESC LIMIT ? OFFSET ?", [*values, page_size, (page - 1) * page_size]).fetchall()
    return {"data": [decode_task(row) for row in rows], "total": total, "page": page, "page_size": page_size}


@app.post("/api/v1/tasks/", status_code=201)
def create_task(request: TaskRequest) -> dict[str, Any]:
    if request.skill_id not in skill_contracts():
        raise HTTPException(status_code=400, detail="Unknown skill_id")
    with db(WORKSPACE_DB) as connection:
        cursor = connection.execute(
            """INSERT INTO _task_queue (task_type,title,skill_id,params,status,priority,scheduled_at,max_retries)
               VALUES (?,?,?,?, 'pending',?,?,?)""",
            (request.task_type, request.title, request.skill_id, json.dumps(request.params, ensure_ascii=False), request.priority, request.scheduled_at, request.max_retries),
        )
        row = connection.execute("SELECT * FROM _task_queue WHERE id=?", (cursor.lastrowid,)).fetchone()
    emit_event("task.created", {"task_id": row["id"], "skill_id": row["skill_id"]})
    return decode_task(row)


@app.get("/api/v1/tasks/{task_id}")
def get_task(task_id: int) -> dict[str, Any]:
    with db(WORKSPACE_DB) as connection:
        row = connection.execute("SELECT * FROM _task_queue WHERE id=?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found")
    return decode_task(row)


@app.post("/api/v1/tasks/{task_id}/cancel")
def cancel_task(task_id: int) -> dict[str, Any]:
    with db(WORKSPACE_DB) as connection:
        connection.execute("UPDATE _task_queue SET status='cancelled', completed_at=datetime('now'), updated_at=datetime('now') WHERE id=? AND status IN ('pending','running')", (task_id,))
        row = connection.execute("SELECT * FROM _task_queue WHERE id=?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found")
    return decode_task(row)


@app.post("/api/v1/tasks/{task_id}/retry")
def retry_task(task_id: int) -> dict[str, Any]:
    with db(WORKSPACE_DB) as connection:
        connection.execute("UPDATE _task_queue SET status='pending', error_message=NULL, scheduled_at=NULL, updated_at=datetime('now') WHERE id=? AND status='failed'", (task_id,))
        row = connection.execute("SELECT * FROM _task_queue WHERE id=?", (task_id,)).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Task not found")
    return decode_task(row)


@app.get("/api/v1/logs/stats")
def log_stats() -> dict[str, Any]:
    return get_log_stats()


@app.get("/api/v1/logs/")
def logs(request: Request) -> dict[str, Any]:
    params = dict(request.query_params)
    return query_logs(
        skill_id=params.get("skill_id"), status=params.get("status"), trigger_source=params.get("trigger_source"),
        page=int(params.get("page", params.get("current", 1))), page_size=int(params.get("page_size", params.get("pageSize", 20))),
        sort_by=params.get("sort_by", "started_at"), sort_order=params.get("sort_order", "desc"),
    )


@app.get("/api/v1/data/{table}")
def list_data(table: str, request: Request) -> dict[str, Any]:
    table = checked_table(table)
    params = dict(request.query_params)
    page = max(1, int(params.pop("page", params.pop("current", "1"))))
    page_size = min(500, max(1, int(params.pop("page_size", params.pop("pageSize", "20")))))
    params.pop("keyword", None)
    with db(BUSINESS_DB) as connection:
        columns = table_columns(connection, table)
        clauses: list[str] = []
        values: list[Any] = []
        if "tenant_id" in columns:
            clauses.append("tenant_id = ?")
            values.append("demo")
        aliases = {"name": "display_name"} if table == "connections" else {}
        for raw_key, value in params.items():
            key = aliases.get(raw_key, raw_key)
            if key not in columns or value == "":
                continue
            if key in {"status", "platform", "ownership", "skill_id", "connection_id"}:
                clauses.append(f'"{key}" = ?')
                values.append(value)
            elif columns[key]["type"].upper().startswith("TEXT"):
                clauses.append(f'"{key}" LIKE ?')
                values.append(f"%{value}%")
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        total = int(connection.execute(f'SELECT COUNT(*) FROM "{table}" {where}', values).fetchone()[0])
        order_column = "updated_at" if "updated_at" in columns else "created_at" if "created_at" in columns else next(iter(columns))
        rows = connection.execute(f'SELECT * FROM "{table}" {where} ORDER BY "{order_column}" DESC LIMIT ? OFFSET ?', [*values, page_size, (page - 1) * page_size]).fetchall()
    return {"data": [normalize_business_row(table, row) for row in rows], "total": total, "page": page, "page_size": page_size}


@app.post("/api/v1/data/{table}", status_code=201)
def create_data(table: str, payload: dict[str, Any]) -> Any:
    table = checked_table(table)
    tenant_id = str(payload.get("tenant_id", "demo"))
    if table == "products":
        result = legacy_request("POST", "/api/products/import", {
            "tenantId": tenant_id, "platform": payload.get("platform"), "url": payload.get("url"),
            "ownership": payload.get("ownership", "own"), "title": payload.get("title"),
            "brand": payload.get("brand"), "description": payload.get("description"), "raw": {}, "metrics": [],
        })
        return result.get("product", result)
    if table == "connections":
        credential = payload.get("credential")
        platform = str(payload.get("platform") or "")
        default_adapters = {"shopify": "shopify", "amazon": "amazon_sp_api", "ebay": "ebay", "facebook": "meta", "instagram": "meta", "linkedin": "webhook", "tiktok": "tiktok"}
        requested_adapter = payload.get("adapter")
        adapter = requested_adapter if requested_adapter else default_adapters.get(platform, "mock")
        result = legacy_request("POST", "/api/connections", {
            "tenantId": tenant_id, "platform": platform, "adapter": adapter,
            "displayName": payload.get("name") or payload.get("display_name"), "config": {}, "secrets": {"credential": credential} if credential else {},
        })
        return result.get("connection", result)
    if table == "publish_jobs":
        result = legacy_request("POST", "/api/publish-jobs", {
            "tenantId": tenant_id, "platform": payload.get("platform"), "content": payload.get("content"),
            "mediaUrls": [], "mode": "draft", "dryRun": True, "runNow": False,
        })
        return result.get("job", result)
    if table == "knowledge_documents":
        result = legacy_request("POST", "/api/knowledge", {"tenantId": tenant_id, "title": payload.get("title"), "content": payload.get("content"), "tags": payload.get("tags", [])})
        return result.get("document", result)
    raise HTTPException(status_code=405, detail=f"Create is not supported for {table}; use its workflow API")


@app.put("/api/v1/data/{table}/{record_id}")
def update_data(table: str, record_id: str, payload: dict[str, Any]) -> dict[str, Any]:
    table = checked_table(table)
    if table == "connections":
        legacy_payload: dict[str, Any] = {"tenantId": "demo"}
        if display_name := payload.get("name") or payload.get("display_name"):
            legacy_payload["displayName"] = display_name
        if payload.get("credential"):
            legacy_payload["secrets"] = {"credential": payload["credential"]}
        result = legacy_request("PATCH", f"/api/connections/{record_id}", legacy_payload)
        return result.get("connection", result)
    with db(BUSINESS_DB) as connection:
        columns = table_columns(connection, table)
        updates = {key: value for key, value in payload.items() if key in columns and key not in {"id", "tenant_id", "created_at", *SENSITIVE_COLUMNS}}
        if "updated_at" in columns:
            updates["updated_at"] = datetime.now(timezone.utc).isoformat()
        if not updates:
            raise HTTPException(status_code=400, detail="No editable fields supplied")
        assignments = ", ".join(f'"{key}"=?' for key in updates)
        connection.execute(f'UPDATE "{table}" SET {assignments} WHERE id=? AND tenant_id=?', [*updates.values(), record_id, "demo"])
        row = connection.execute(f'SELECT * FROM "{table}" WHERE id=? AND tenant_id=?', (record_id, "demo")).fetchone()
    if not row:
        raise HTTPException(status_code=404, detail="Record not found")
    return normalize_business_row(table, row)


@app.delete("/api/v1/data/{table}/{record_id}", status_code=204)
def delete_data(table: str, record_id: str) -> None:
    table = checked_table(table)
    if table not in {"products", "publish_jobs", "sync_jobs", "connections", "knowledge_documents"}:
        raise HTTPException(status_code=405, detail="Delete is not permitted for this table")
    with db(BUSINESS_DB) as connection:
        cursor = connection.execute(f'DELETE FROM "{table}" WHERE id=? AND tenant_id=?', (record_id, "demo"))
    if cursor.rowcount == 0:
        raise HTTPException(status_code=404, detail="Record not found")


event_queues: set[asyncio.Queue[str]] = set()


def emit_event(event_type: str, data: dict[str, Any]) -> None:
    message = json.dumps({"type": event_type, "data": data, "timestamp": datetime.now(timezone.utc).isoformat()}, ensure_ascii=False)
    for queue in list(event_queues):
        try:
            queue.put_nowait(message)
        except asyncio.QueueFull:
            continue


@app.get("/api/v1/events/stream")
async def events_stream() -> StreamingResponse:
    queue: asyncio.Queue[str] = asyncio.Queue(maxsize=100)
    event_queues.add(queue)

    async def stream():
        with db(WORKSPACE_DB) as connection:
            seen = {row["key"]: row["value"] for row in connection.execute("SELECT key,value FROM _skill_data WHERE skill_id='task-scheduler' AND key LIKE 'event:%'").fetchall()}
        try:
            yield f"data: {json.dumps({'type': 'connected'})}\n\n"
            while True:
                try:
                    message = await asyncio.wait_for(queue.get(), timeout=1)
                    yield f"data: {message}\n\n"
                except asyncio.TimeoutError:
                    with db(WORKSPACE_DB) as connection:
                        rows = connection.execute("SELECT key,value FROM _skill_data WHERE skill_id='task-scheduler' AND key LIKE 'event:%'").fetchall()
                    emitted = False
                    for row in rows:
                        if seen.get(row["key"]) != row["value"]:
                            seen[row["key"]] = row["value"]
                            yield f"data: {row['value']}\n\n"
                            emitted = True
                    if not emitted:
                        yield ": heartbeat\n\n"
        finally:
            event_queues.discard(queue)

    return StreamingResponse(stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})
