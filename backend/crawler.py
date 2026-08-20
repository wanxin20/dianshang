"""Operator-configured public-page collection backed by the TypeScript Crawlee worker."""

from __future__ import annotations

import hashlib
import ipaddress
import json
import os
import shutil
import sqlite3
import subprocess
import tempfile
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit
from urllib.request import urlopen

from intelligence import connect, insert_snapshot, upsert_product


ROOT = Path(__file__).resolve().parent.parent
CRAWL_SCRIPT = ROOT / "scripts" / "crawl-product.ts"
CHANNEL_SCRIPT = ROOT / "scripts" / "crawl-channel.ts"
CHANNEL_CATALOG: dict[str, dict[str, Any]] = {
    "amazon": {"label": "Amazon", "entity_types": ["product"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "facebook": {"label": "Facebook", "entity_types": ["page", "post", "video"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "ebay": {"label": "eBay", "entity_types": ["product"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "instagram": {"label": "Instagram", "entity_types": ["profile", "post", "video"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "walmart": {"label": "Walmart", "entity_types": ["product"], "live_mode": "public_page", "preferred_engine": "crawlee-cheerio"},
    "tiktok": {"label": "TikTok", "entity_types": ["product", "profile", "video"], "live_mode": "public_page", "preferred_engine": "crawlee-cheerio"},
    "aliexpress": {"label": "AliExpress", "entity_types": ["product"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "google": {"label": "Google", "entity_types": ["search_result"], "live_mode": "browser_page", "preferred_engine": "crawlee-playwright"},
    "shopify": {"label": "Shopify 独立站", "entity_types": ["product"], "live_mode": "public_page", "preferred_engine": "crawlee-cheerio"},
    "youtube": {"label": "YouTube", "entity_types": ["profile", "video"], "live_mode": "public_page", "preferred_engine": "crawlee-cheerio"},
}
COLLECTOR_ENGINES = {"crawlee-cheerio", "crawlee-playwright"}
BROWSER_CHANNELS = {"amazon", "facebook", "ebay", "instagram", "aliexpress", "google"}
SUPPORTED_PLATFORMS = {
    "amazon", "ebay", "walmart", "aliexpress", "shopify", "facebook",
    "instagram", "tiktok", "google", "youtube", "generic",
}
ACCESS_MODES = {"operator_controlled", "owned_site", "data_provider"}
RESULT_PREFIX = "COMMERCEPILOT_RESULT:"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def normalize_public_url(raw_url: str) -> tuple[str, str]:
    try:
        parsed = urlsplit(str(raw_url).strip())
    except ValueError as error:
        raise ValueError("URL 格式不正确") from error
    if parsed.scheme.lower() != "https":
        raise ValueError("仅允许 HTTPS 公开页面")
    if not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("URL 必须包含合法公开域名，且不得携带用户名或密码")
    hostname = parsed.hostname.rstrip(".").lower()
    if hostname in {"localhost", "localhost.localdomain"}:
        raise ValueError("禁止采集本机或内网地址")
    try:
        if ipaddress.ip_address(hostname).is_private or ipaddress.ip_address(hostname).is_loopback:
            raise ValueError("禁止采集本机或内网地址")
    except ValueError as error:
        if str(error) == "禁止采集本机或内网地址":
            raise
    port = f":{parsed.port}" if parsed.port and parsed.port != 443 else ""
    canonical = urlunsplit(("https", f"{hostname}{port}", parsed.path or "/", parsed.query, ""))
    return canonical, hostname


def validate_access_mode(mode: str) -> None:
    if mode not in ACCESS_MODES:
        raise ValueError("access_mode must be operator_controlled, owned_site or data_provider")


def resolve_collector_engine(channel: str | None, access_mode: str = "operator_controlled", explicit: str | None = None) -> str:
    if explicit in COLLECTOR_ENGINES:
        return explicit
    if access_mode == "operator_controlled" and channel in BROWSER_CHANNELS:
        return "crawlee-playwright"
    return "crawlee-cheerio"


def resolve_robots_policy(engine: str, access_mode: str = "operator_controlled") -> str:
    return "operator_recorded" if engine == "crawlee-playwright" and access_mode == "operator_controlled" else "fail_closed"


def engine_from_source(source: dict[str, Any], request_explicit: str | None = None) -> str:
    stored = source.get("collector_engine")
    if request_explicit in COLLECTOR_ENGINES:
        return resolve_collector_engine(str(source.get("platform") or ""), str(source.get("access_mode") or "operator_controlled"), request_explicit)
    if stored == "crawlee-cheerio" and source.get("platform") in BROWSER_CHANNELS and source.get("access_mode") == "operator_controlled":
        stored = None
    return resolve_collector_engine(str(source.get("platform") or ""), str(source.get("access_mode") or "operator_controlled"), stored)


def worker_timeout_seconds(engine: str, url_count: int = 1) -> int:
    if engine != "crawlee-playwright":
        return 75
    return min(900, 90 + max(1, url_count) * 90)


def probe_operator_browser() -> dict[str, Any]:
    cdp_url = os.environ.get("BROWSER_CDP_URL", "http://127.0.0.1:9222").rstrip("/")
    try:
        with urlopen(f"{cdp_url}/json/version", timeout=2) as response:
            payload = json.loads(response.read().decode("utf-8", errors="replace"))
        return {
            "connected": True,
            "cdp_url": cdp_url,
            "browser": payload.get("Browser"),
            "channel": os.environ.get("BROWSER_CHANNEL", "msedge"),
            "reuse_login": True,
        }
    except Exception:
        return {
            "connected": False,
            "cdp_url": cdp_url,
            "browser": None,
            "channel": os.environ.get("BROWSER_CHANNEL", "msedge"),
            "reuse_login": False,
            "hint": "运行 scripts/start-operator-browser.ps1；复用日常登录态时先退出 Edge/Chrome，再加 -UseDefaultProfile",
        }


def decode_source(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("采集源不存在")
    item = dict(row)
    item["enabled"] = bool(item["enabled"])
    item["entity_types"] = json.loads(item.pop("entity_types_json", "[]") or "[]")
    return item


def decode_run(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("采集任务不存在")
    item = dict(row)
    item["parsed"] = json.loads(item.pop("parsed_json") or "null")
    return item


def decode_batch(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("渠道批次不存在")
    return dict(row)


def decode_item(row: sqlite3.Row | None) -> dict[str, Any]:
    if row is None:
        raise ValueError("渠道条目不存在")
    item = dict(row)
    item["parsed"] = json.loads(item.pop("parsed_json") or "null")
    return item


def list_channels() -> dict[str, Any]:
    return {
        "data": [{"id": channel, **definition} for channel, definition in CHANNEL_CATALOG.items()],
        "total": len(CHANNEL_CATALOG),
    }


def save_source(payload: dict[str, Any], *, tenant_id: str = "demo") -> dict[str, Any]:
    raw_domain = str(payload.get("domain") or "").strip()
    if "://" in raw_domain:
        _, domain = normalize_public_url(raw_domain)
    else:
        _, domain = normalize_public_url(f"https://{raw_domain}/")
    platform = str(payload.get("channel") or payload.get("platform") or "shopify").lower()
    if platform not in SUPPORTED_PLATFORMS:
        raise ValueError(f"暂不支持平台类型: {platform}")
    marketplace = str(payload.get("marketplace") or "GLOBAL").strip().upper()
    name = str(payload.get("name") or f"{domain} · {marketplace}").strip()
    access_mode = str(payload.get("access_mode") or "operator_controlled")
    validate_access_mode(access_mode)
    entry_url = str(payload.get("entry_url") or f"https://{domain}/").strip()
    normalized_entry_url, entry_hostname = normalize_public_url(entry_url)
    if entry_hostname != domain:
        raise ValueError("入口 URL 必须与采集源域名一致")
    brand_scope = str(payload.get("brand_scope") or payload.get("brand") or "").strip() or None
    entity_types = payload.get("entity_types") or CHANNEL_CATALOG.get(platform, {}).get("entity_types", ["product"])
    discovery_limit = min(100, max(1, int(payload.get("discovery_limit", 20))))
    rate_limit = int(payload.get("rate_limit_per_minute", 6))
    if not 1 <= rate_limit <= 30:
        raise ValueError("每分钟请求数必须在 1 到 30 之间")
    collector_engine = resolve_collector_engine(platform, access_mode, payload.get("collector_engine") or payload.get("engine"))
    timestamp = now_iso()
    with connect() as connection:
        existing = connection.execute(
            "SELECT id,created_at FROM crawler_sources WHERE tenant_id=? AND domain=? AND marketplace=?",
            (tenant_id, domain, marketplace),
        ).fetchone()
        source_id = str(payload.get("id") or (existing["id"] if existing else f"crawl-src-{uuid.uuid4().hex[:16]}"))
        created_at = existing["created_at"] if existing else timestamp
        enabled = 1 if payload.get("enabled", True) else 0
        connection.execute(
            """INSERT INTO crawler_sources (
                 id,tenant_id,name,domain,platform,marketplace,enabled,
                 rate_limit_per_minute,collector_engine,last_status,created_at,updated_at,entry_url,brand_scope,
                 access_mode,entity_types_json,discovery_limit
               ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
               ON CONFLICT(tenant_id,domain,marketplace) DO UPDATE SET
                 name=excluded.name,platform=excluded.platform,enabled=excluded.enabled,
                 rate_limit_per_minute=excluded.rate_limit_per_minute,
                 entry_url=excluded.entry_url,brand_scope=excluded.brand_scope,access_mode=excluded.access_mode,
                 entity_types_json=excluded.entity_types_json,discovery_limit=excluded.discovery_limit,
                 collector_engine=excluded.collector_engine,
                 last_status=CASE WHEN excluded.enabled=1 THEN 'configured' ELSE 'disabled' END,
                 updated_at=excluded.updated_at""",
            (
                source_id, tenant_id, name, domain, platform, marketplace, enabled,
                rate_limit, collector_engine, "configured" if enabled else "disabled", created_at, timestamp,
                normalized_entry_url, brand_scope, access_mode, json.dumps(entity_types, ensure_ascii=False), discovery_limit,
            ),
        )
        row = connection.execute(
            "SELECT * FROM crawler_sources WHERE tenant_id=? AND domain=? AND marketplace=?",
            (tenant_id, domain, marketplace),
        ).fetchone()
    return decode_source(row)


def get_source(source_id: str, *, tenant_id: str = "demo") -> dict[str, Any]:
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM crawler_sources WHERE id=? AND tenant_id=?", (source_id, tenant_id)
        ).fetchone()
    return decode_source(row)


def list_sources(*, tenant_id: str = "demo", page: int = 1, page_size: int = 20) -> dict[str, Any]:
    page = max(1, page)
    page_size = min(200, max(1, page_size))
    with connect() as connection:
        total = int(connection.execute(
            "SELECT COUNT(*) FROM crawler_sources WHERE tenant_id=?", (tenant_id,)
        ).fetchone()[0])
        rows = connection.execute(
            "SELECT * FROM crawler_sources WHERE tenant_id=? ORDER BY updated_at DESC LIMIT ? OFFSET ?",
            (tenant_id, page_size, (page - 1) * page_size),
        ).fetchall()
    return {"data": [decode_source(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def list_runs(*, tenant_id: str = "demo", page: int = 1, page_size: int = 20) -> dict[str, Any]:
    page = max(1, page)
    page_size = min(200, max(1, page_size))
    with connect() as connection:
        total = int(connection.execute(
            "SELECT COUNT(*) FROM crawler_runs WHERE tenant_id=?", (tenant_id,)
        ).fetchone()[0])
        rows = connection.execute(
            """SELECT r.*,s.name source_name,s.platform,s.marketplace
               FROM crawler_runs r JOIN crawler_sources s ON s.id=r.source_id
               WHERE r.tenant_id=? ORDER BY r.started_at DESC LIMIT ? OFFSET ?""",
            (tenant_id, page_size, (page - 1) * page_size),
        ).fetchall()
    return {"data": [decode_run(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def list_batches(*, tenant_id: str = "demo", page: int = 1, page_size: int = 20, channel: str | None = None) -> dict[str, Any]:
    page = max(1, page)
    page_size = min(200, max(1, page_size))
    clauses = ["b.tenant_id=?"]
    values: list[Any] = [tenant_id]
    if channel:
        clauses.append("b.channel=?")
        values.append(channel)
    where = " AND ".join(clauses)
    with connect() as connection:
        total = int(connection.execute(f"SELECT COUNT(*) FROM crawler_batches b WHERE {where}", values).fetchone()[0])
        rows = connection.execute(
            f"""SELECT b.*,s.name source_name FROM crawler_batches b
                JOIN crawler_sources s ON s.id=b.source_id WHERE {where}
                ORDER BY b.started_at DESC LIMIT ? OFFSET ?""",
            (*values, page_size, (page - 1) * page_size),
        ).fetchall()
    return {"data": [decode_batch(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def list_batch_items(batch_id: str, *, tenant_id: str = "demo", page: int = 1, page_size: int = 100) -> dict[str, Any]:
    page = max(1, page)
    page_size = min(500, max(1, page_size))
    with connect() as connection:
        total = int(connection.execute(
            "SELECT COUNT(*) FROM crawler_items WHERE batch_id=? AND tenant_id=?", (batch_id, tenant_id)
        ).fetchone()[0])
        rows = connection.execute(
            """SELECT * FROM crawler_items WHERE batch_id=? AND tenant_id=?
               ORDER BY discovered_at,id LIMIT ? OFFSET ?""",
            (batch_id, tenant_id, page_size, (page - 1) * page_size),
        ).fetchall()
    return {"data": [decode_item(row) for row in rows], "total": total, "page": page, "page_size": page_size}


def delete_source(source_id: str, *, tenant_id: str = "demo") -> None:
    with connect() as connection:
        runs = int(connection.execute(
            "SELECT COUNT(*) FROM crawler_runs WHERE source_id=? AND tenant_id=?", (source_id, tenant_id)
        ).fetchone()[0])
        if runs:
            cursor = connection.execute(
                "UPDATE crawler_sources SET enabled=0,last_status='disabled',updated_at=? WHERE id=? AND tenant_id=?",
                (now_iso(), source_id, tenant_id),
            )
        else:
            cursor = connection.execute(
                "DELETE FROM crawler_sources WHERE id=? AND tenant_id=?", (source_id, tenant_id)
            )
    if cursor.rowcount == 0:
        raise ValueError("采集源不存在")


def _collector_env(engine: str) -> dict[str, str]:
    environment = os.environ.copy()
    environment["PUBLIC_PAGE_COLLECTION_ENABLED"] = "true"
    environment["CRAWLEE_PERSIST_STORAGE"] = "false"
    if engine == "crawlee-playwright":
        environment.setdefault("BROWSER_CDP_URL", "http://127.0.0.1:9222")
        environment.setdefault("BROWSER_CHANNEL", "msedge")
        environment.setdefault("BROWSER_PROFILE_DIR", str(ROOT / "data" / "browser-profile-msedge"))
        environment.setdefault("BROWSER_HEADED", "true")
    else:
        environment.setdefault("COLLECTOR_USER_AGENT", "CommercePilotBot/1.0")
    return environment


def _run_crawlee(payload: dict[str, Any]) -> dict[str, Any]:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("未找到 Node.js，无法启动 Crawlee")
    if not CRAWL_SCRIPT.exists():
        raise RuntimeError("Crawlee 工作脚本不存在")
    engine = str(payload.get("engine") or "crawlee-cheerio")
    environment = _collector_env(engine)
    with tempfile.TemporaryDirectory(prefix="commercepilot-crawl-") as storage_dir:
        environment["CRAWLEE_STORAGE_DIR"] = storage_dir
        process = subprocess.run(
            [node, "--import", "tsx", str(CRAWL_SCRIPT)],
            cwd=ROOT,
            input=json.dumps(payload, ensure_ascii=False),
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=worker_timeout_seconds(engine),
            env=environment,
            check=False,
        )
    for line in reversed(process.stdout.splitlines()):
        if line.startswith(RESULT_PREFIX):
            result = json.loads(line[len(RESULT_PREFIX):])
            if result.get("ok"):
                return dict(result["snapshot"])
            raise RuntimeError(str(result.get("error") or "Crawlee 采集失败"))
    detail = (process.stderr or process.stdout).strip()[-1200:]
    raise RuntimeError(detail or f"Crawlee 进程异常退出（{process.returncode}）")


def _run_channel_worker(payload: dict[str, Any]) -> dict[str, Any]:
    node = shutil.which("node")
    if not node:
        raise RuntimeError("未找到 Node.js，无法启动渠道采集器")
    if not CHANNEL_SCRIPT.exists():
        raise RuntimeError("渠道采集工作脚本不存在")
    engine = str(payload.get("engine") or "crawlee-cheerio")
    url_count = len(payload.get("urls") or ([payload.get("url")] if payload.get("url") else [payload.get("entryUrl")]))
    environment = _collector_env(engine)
    with tempfile.TemporaryDirectory(prefix="commercepilot-channel-") as storage_dir:
        environment["CRAWLEE_STORAGE_DIR"] = storage_dir
        process = subprocess.run(
            [node, "--import", "tsx", str(CHANNEL_SCRIPT)], cwd=ROOT,
            input=json.dumps(payload, ensure_ascii=False), capture_output=True, text=True,
            encoding="utf-8", errors="replace", timeout=worker_timeout_seconds(engine, url_count),
            env=environment, check=False,
        )
    for line in reversed(process.stdout.splitlines()):
        if line.startswith(RESULT_PREFIX):
            result = json.loads(line[len(RESULT_PREFIX):])
            if result.get("ok"):
                return dict(result["result"])
            raise RuntimeError(str(result.get("error") or "渠道采集失败"))
    detail = (process.stderr or process.stdout).strip()[-1200:]
    raise RuntimeError(detail or f"渠道采集进程异常退出（{process.returncode}）")


def _source_for_request(params: dict[str, Any], hostname: str, tenant_id: str) -> dict[str, Any]:
    if params.get("source_id"):
        source = get_source(str(params["source_id"]), tenant_id=tenant_id)
        if source["domain"] != hostname:
            raise ValueError("页面域名与所选采集源不一致")
        if not source["enabled"]:
            raise ValueError("采集源已停用")
        validate_access_mode(str(source.get("access_mode") or "operator_controlled"))
        return source
    return save_source(
        {
            "name": params.get("source_name"),
            "domain": hostname,
            "platform": params.get("channel") or params.get("platform", "shopify"),
            "marketplace": params.get("marketplace", "GLOBAL"),
            "entry_url": params.get("entry_url") or params.get("url") or f"https://{hostname}/",
            "brand_scope": params.get("brand"),
            "access_mode": params.get("access_mode") or "operator_controlled",
            "rate_limit_per_minute": params.get("rate_limit_per_minute", 6),
            "collector_engine": params.get("collector_engine") or params.get("engine"),
        },
        tenant_id=tenant_id,
    )


def collect_product_page(params: dict[str, Any]) -> dict[str, Any]:
    tenant_id = str(params.get("tenant_id") or "demo")
    url, hostname = normalize_public_url(str(params.get("url") or ""))
    ownership_input = str(params.get("ownership") or "competitor")
    ownership = "owned" if ownership_input in {"own", "owned"} else ownership_input
    if ownership not in {"owned", "competitor"}:
        raise ValueError("ownership must be owned or competitor")
    if params.get("dry_run", False):
        if params.get("source_id"):
            source = get_source(str(params["source_id"]), tenant_id=tenant_id)
            if source["domain"] != hostname or not source["enabled"]:
                raise ValueError("页面域名与可用采集源不一致")
            access_mode = str(source.get("access_mode") or "operator_controlled")
            channel = str(source.get("platform") or params.get("platform") or "")
            engine = resolve_collector_engine(channel, access_mode, source.get("collector_engine"))
        else:
            access_mode = str(params.get("access_mode") or "operator_controlled")
            validate_access_mode(access_mode)
            channel = str(params.get("channel") or params.get("platform") or "")
            engine = resolve_collector_engine(channel, access_mode, params.get("collector_engine") or params.get("engine"))
        return {
            "dry_run": True,
            "plan": {
                "engine": engine,
                "url": url,
                "domain": hostname,
                "source_id": params.get("source_id"),
                "robots_policy": resolve_robots_policy(engine, access_mode),
                "max_concurrency": 1,
                "login_or_captcha_bypass": False,
                "headed_browser": engine == "crawlee-playwright",
                "operator_browser": probe_operator_browser() if engine == "crawlee-playwright" else None,
            },
        }
    source = _source_for_request(params, hostname, tenant_id)
    platform = str(params.get("platform") or source["platform"] or "generic")
    if platform not in SUPPORTED_PLATFORMS:
        raise ValueError(f"暂不支持平台类型: {platform}")
    marketplace = str(params.get("marketplace") or source["marketplace"] or "GLOBAL").upper()
    access_mode = str(source.get("access_mode") or params.get("access_mode") or "operator_controlled")
    engine = engine_from_source(source, params.get("collector_engine") or params.get("engine"))
    robots_policy = resolve_robots_policy(engine, access_mode)
    run_id = f"crawl-run-{uuid.uuid4().hex[:18]}"
    started_at = now_iso()
    with connect() as connection:
        connection.execute(
            """INSERT INTO crawler_runs (
                 id,tenant_id,source_id,url,ownership,status,collector_engine,robots_status,started_at,created_at
               ) VALUES (?,?,?,?,?,'running',?,?,?,?)""",
            (run_id, tenant_id, source["id"], url, ownership, engine, "pending", started_at, started_at),
        )
        connection.execute(
            "UPDATE crawler_sources SET last_status='running',last_error=NULL,updated_at=? WHERE id=?",
            (started_at, source["id"]),
        )
    try:
        snapshot = _run_crawlee({
            "url": url,
            "ownership": "own" if ownership == "owned" else "competitor",
            "platform": platform,
            "rateLimitPerMinute": source["rate_limit_per_minute"],
            "accessMode": access_mode,
            "engine": engine,
        })
        entity_id = str(snapshot.get("externalId") or f"url-{hashlib.sha256(url.encode('utf-8')).hexdigest()[:18]}")
        observed_at = str(snapshot.get("observedAt") or now_iso())
        title = str(snapshot.get("title") or "未命名商品")
        metrics = list(snapshot.get("metrics") or [])
        metric_values = {str(item.get("name")): item.get("value") for item in metrics if isinstance(item, dict)}
        has_price = snapshot.get("price") is not None
        quality = "valid" if title != "未命名商品" and has_price else "partial"
        confidence = 0.95 if quality == "valid" else 0.8
        product = upsert_product(
            {
                "ownership": ownership,
                "platform": platform,
                "marketplace": marketplace,
                "currency": snapshot.get("currency"),
                "entity_id": entity_id,
                "brand": snapshot.get("brand"),
                "product_name": title,
                "listing_title": title,
                "source_url": url,
                "source_system": "crawlee_public_page",
                "collected_at": observed_at,
                "data_source_type": "observed",
                "confidence": confidence,
                "is_estimated": False,
                "data_quality_status": quality,
                "notes": f"crawler_source={source['id']}",
                "crawler_snapshot": snapshot,
            },
            tenant_id=tenant_id,
        )
        data = {
            "title": title,
            "brand": snapshot.get("brand"),
            "description": snapshot.get("description"),
            "price": snapshot.get("price"),
            "currency": snapshot.get("currency"),
            "availability": snapshot.get("availability"),
            "image_url": snapshot.get("imageUrl"),
            "rating_avg": metric_values.get("rating"),
            "review_count": metric_values.get("review_count"),
            "metrics": metrics,
        }
        saved_snapshot = insert_snapshot(
            {
                "ownership": ownership,
                "snapshot_type": "competitor_listing" if ownership == "competitor" else "owned_listing_price",
                "platform": platform,
                "marketplace": marketplace,
                "entity_id": entity_id,
                "snapshot_at": observed_at,
                "currency": snapshot.get("currency"),
                "data": data,
                "source_url": url,
                "source_system": "crawlee_public_page",
                "raw_source_ref": run_id,
                "collected_at": observed_at,
                "data_source_type": "observed",
                "confidence": confidence,
                "is_estimated": False,
                "data_quality_status": quality,
            },
            tenant_id=tenant_id,
        )
        completed_at = now_iso()
        with connect() as connection:
            connection.execute(
                """UPDATE crawler_runs SET status='completed',robots_status=?,product_record_id=?,
                     snapshot_record_id=?,parsed_json=?,completed_at=? WHERE id=?""",
                (
                    "operator_recorded" if robots_policy == "operator_recorded" else "allowed",
                    product["record_id"], saved_snapshot["record_id"], json.dumps(snapshot, ensure_ascii=False), completed_at, run_id,
                ),
            )
            connection.execute(
                """UPDATE crawler_sources SET last_collected_at=?,last_status='completed',last_error=NULL,updated_at=?
                   WHERE id=?""",
                (completed_at, completed_at, source["id"]),
            )
        return {
            "run": get_run(run_id, tenant_id=tenant_id),
            "source": get_source(source["id"], tenant_id=tenant_id),
            "product": product,
            "snapshot": saved_snapshot,
        }
    except Exception as error:
        message = str(error)
        robots_status = "blocked" if "robots.txt" in message and "不允许" in message else "unavailable" if "robots.txt" in message else "pending"
        completed_at = now_iso()
        with connect() as connection:
            connection.execute(
                "UPDATE crawler_runs SET status='failed',robots_status=?,error=?,completed_at=? WHERE id=?",
                (robots_status, message[:2000], completed_at, run_id),
            )
            connection.execute(
                "UPDATE crawler_sources SET last_status='failed',last_error=?,updated_at=? WHERE id=?",
                (message[:1000], completed_at, source["id"]),
            )
        raise


def get_run(run_id: str, *, tenant_id: str = "demo") -> dict[str, Any]:
    with connect() as connection:
        row = connection.execute(
            "SELECT * FROM crawler_runs WHERE id=? AND tenant_id=?", (run_id, tenant_id)
        ).fetchone()
    return decode_run(row)


def _batch_status_from_error(message: str) -> str:
    lowered = message.lower()
    return "blocked" if "robots.txt" in lowered or "captcha" in lowered or "access denied" in lowered else "failed"


def discover_channel(params: dict[str, Any]) -> dict[str, Any]:
    tenant_id = str(params.get("tenant_id") or "demo")
    channel = str(params.get("channel") or "").lower()
    if channel not in CHANNEL_CATALOG:
        raise ValueError("channel 必须是已配置的十个渠道之一")
    entry_url, hostname = normalize_public_url(str(params.get("entry_url") or params.get("url") or ""))
    limit = min(100, max(1, int(params.get("limit") or params.get("discovery_limit") or 20)))
    ownership = "owned" if str(params.get("ownership") or "competitor") in {"own", "owned"} else "competitor"
    access_mode = str(params.get("access_mode") or "operator_controlled")
    engine = resolve_collector_engine(channel, access_mode, params.get("collector_engine") or params.get("engine"))
    if params.get("dry_run"):
        return {
            "dry_run": True,
            "plan": {
                "mode": "discover", "channel": channel, "entry_url": entry_url, "limit": limit,
                "engine": engine, "robots_policy": resolve_robots_policy(engine, access_mode),
                "operator_controlled": access_mode == "operator_controlled",
                "headed_browser": engine == "crawlee-playwright",
                "login_or_captcha_bypass": False,
                "operator_browser": probe_operator_browser() if engine == "crawlee-playwright" else None,
            },
        }
    source_params = {**params, "channel": channel, "entry_url": entry_url}
    source = _source_for_request(source_params, hostname, tenant_id)
    batch_id = f"crawl-batch-{uuid.uuid4().hex[:18]}"
    started_at = now_iso()
    with connect() as connection:
        connection.execute(
            """INSERT INTO crawler_batches (
                 id,tenant_id,source_id,channel,entry_url,brand,ownership,run_mode,status,requested_limit,started_at,created_at
               ) VALUES (?,?,?,?,?,?,?,'discover','running',?,?,?)""",
            (batch_id, tenant_id, source["id"], channel, entry_url, params.get("brand") or source.get("brand_scope"),
             ownership, limit, started_at, started_at),
        )
        connection.execute("UPDATE crawler_sources SET last_status='running',last_error=NULL,updated_at=? WHERE id=?", (started_at, source["id"]))
    try:
        result = _run_channel_worker({
            "mode": "discover", "channel": channel, "entryUrl": entry_url,
            "brand": params.get("brand") or source.get("brand_scope"), "limit": limit,
            "rateLimitPerMinute": source["rate_limit_per_minute"],
            "accessMode": source.get("access_mode") or access_mode,
            "engine": engine_from_source(source, params.get("collector_engine") or params.get("engine") or engine),
        })
        items = list(result.get("items") or [])
        timestamp = now_iso()
        with connect() as connection:
            for item in items:
                item_url, _ = normalize_public_url(str(item.get("url") or ""))
                connection.execute(
                    """INSERT OR IGNORE INTO crawler_items (
                         id,tenant_id,batch_id,source_id,channel,entity_type,channel_subtype,url,title,brand,external_id,
                         image_url,status,parsed_json,discovered_at,updated_at
                       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'discovered',?,?,?)""",
                    (
                        f"crawl-item-{uuid.uuid4().hex[:18]}", tenant_id, batch_id, source["id"], channel,
                        item.get("entityType") or "product", item.get("channelSubtype"), item_url, item.get("title"),
                        item.get("brand") or params.get("brand") or source.get("brand_scope"), item.get("externalId"),
                        item.get("imageUrl"), json.dumps(item, ensure_ascii=False), timestamp, timestamp,
                    ),
                )
            discovered_count = int(connection.execute("SELECT COUNT(*) FROM crawler_items WHERE batch_id=?", (batch_id,)).fetchone()[0])
            status = "completed" if discovered_count else "partial"
            connection.execute(
                """UPDATE crawler_batches SET status=?,discovered_count=?,parser_version=?,completed_at=? WHERE id=?""",
                (status, discovered_count, result.get("parserVersion"), timestamp, batch_id),
            )
            connection.execute(
                """UPDATE crawler_sources SET last_discovered_at=?,last_status=?,last_error=NULL,updated_at=? WHERE id=?""",
                (timestamp, "completed" if discovered_count else "configured", timestamp, source["id"]),
            )
        return {"batch": get_batch(batch_id, tenant_id=tenant_id), "items": list_batch_items(batch_id, tenant_id=tenant_id)["data"], "source": get_source(source["id"], tenant_id=tenant_id)}
    except Exception as error:
        message = str(error)
        completed_at = now_iso()
        status = _batch_status_from_error(message)
        with connect() as connection:
            connection.execute(
                "UPDATE crawler_batches SET status=?,error=?,blocked_count=?,failed_count=?,completed_at=? WHERE id=?",
                (status, message[:2000], 1 if status == "blocked" else 0, 1 if status == "failed" else 0, completed_at, batch_id),
            )
            connection.execute("UPDATE crawler_sources SET last_status='failed',last_error=?,updated_at=? WHERE id=?", (message[:1000], completed_at, source["id"]))
        raise


def get_batch(batch_id: str, *, tenant_id: str = "demo") -> dict[str, Any]:
    with connect() as connection:
        row = connection.execute("SELECT * FROM crawler_batches WHERE id=? AND tenant_id=?", (batch_id, tenant_id)).fetchone()
    return decode_batch(row)


def collect_channel_batch(params: dict[str, Any]) -> dict[str, Any]:
    tenant_id = str(params.get("tenant_id") or "demo")
    discovery = None
    batch_id = str(params.get("batch_id") or "")
    if not batch_id:
        discovery = discover_channel({**params, "tenant_id": tenant_id})
        batch_id = str(discovery["batch"]["id"])
    batch = get_batch(batch_id, tenant_id=tenant_id)
    source = get_source(str(batch["source_id"]), tenant_id=tenant_id)
    limit = min(100, max(1, int(params.get("limit") or batch["requested_limit"] or 20)))
    with connect() as connection:
        rows = connection.execute(
            """SELECT * FROM crawler_items WHERE batch_id=? AND tenant_id=? AND status IN ('discovered','failed','blocked')
               ORDER BY discovered_at,id LIMIT ?""", (batch_id, tenant_id, limit)
        ).fetchall()
        connection.execute("UPDATE crawler_batches SET status='running',run_mode='discover_collect',completed_at=NULL,error=NULL WHERE id=?", (batch_id,))
    for row in rows:
        item = decode_item(row)
        item_id = str(item["id"])
        with connect() as connection:
            connection.execute("UPDATE crawler_items SET status='running',error=NULL,updated_at=? WHERE id=?", (now_iso(), item_id))
        try:
            if item["entity_type"] == "product" or batch["channel"] == "google":
                item_host = normalize_public_url(str(item["url"]))[1]
                target_brand = str(batch.get("brand") or "").strip().lower()
                item_hint = f"{item.get('title') or ''} {item['url']}".lower()
                marketplace_channel = batch["channel"] in {"amazon", "ebay", "walmart", "tiktok", "aliexpress"}
                item_ownership = batch["ownership"]
                if item_ownership == "owned" and marketplace_channel and target_brand and target_brand not in item_hint:
                    item_ownership = "competitor"
                collect_params = {
                    "tenant_id": tenant_id, "url": item["url"], "ownership": item_ownership,
                    "platform": batch["channel"], "marketplace": source["marketplace"],
                    "access_mode": source.get("access_mode") or "operator_controlled",
                    "rate_limit_per_minute": source["rate_limit_per_minute"],
                    "collector_engine": engine_from_source(source),
                    "engine": engine_from_source(source),
                }
                if item_host == source["domain"]:
                    collect_params["source_id"] = source["id"]
                result = collect_product_page(collect_params)
                parsed = result["run"]["parsed"]
                product_id = result["product"]["record_id"]
                snapshot_id = result["snapshot"]["record_id"]
            else:
                parsed = _run_channel_worker({
                    "mode": "collect", "channel": batch["channel"], "url": item["url"],
                    "ownership": "own" if batch["ownership"] == "owned" else "competitor",
                    "platform": batch["channel"], "rateLimitPerMinute": source["rate_limit_per_minute"],
                    "accessMode": source.get("access_mode") or "operator_controlled",
                    "engine": engine_from_source(source),
                })
                product_id = snapshot_id = None
            timestamp = now_iso()
            with connect() as connection:
                connection.execute(
                    """UPDATE crawler_items SET status='collected',external_id=COALESCE(?,external_id),title=COALESCE(?,title),
                       brand=COALESCE(?,brand),image_url=COALESCE(?,image_url),product_record_id=?,snapshot_record_id=?,
                       parsed_json=?,collected_at=?,updated_at=? WHERE id=?""",
                    (parsed.get("externalId"), parsed.get("title"), parsed.get("brand"), parsed.get("imageUrl"), product_id,
                     snapshot_id, json.dumps(parsed, ensure_ascii=False), timestamp, timestamp, item_id),
                )
        except Exception as error:
            message = str(error)
            status = _batch_status_from_error(message)
            with connect() as connection:
                connection.execute("UPDATE crawler_items SET status=?,error=?,updated_at=? WHERE id=?", (status, message[:2000], now_iso(), item_id))
    completed_at = now_iso()
    with connect() as connection:
        counts = {row["status"]: int(row["count"]) for row in connection.execute(
            "SELECT status,COUNT(*) count FROM crawler_items WHERE batch_id=? GROUP BY status", (batch_id,)
        ).fetchall()}
        collected = counts.get("collected", 0)
        failed = counts.get("failed", 0)
        blocked = counts.get("blocked", 0)
        skipped = counts.get("skipped", 0)
        remaining = counts.get("discovered", 0) + counts.get("running", 0)
        status = "completed" if collected and not (failed or blocked or remaining) else "blocked" if blocked and not collected else "failed" if failed and not collected else "partial"
        connection.execute(
            """UPDATE crawler_batches SET status=?,collected_count=?,failed_count=?,blocked_count=?,skipped_count=?,completed_at=? WHERE id=?""",
            (status, collected, failed, blocked, skipped, completed_at, batch_id),
        )
        connection.execute(
            """UPDATE crawler_sources SET last_collected_at=?,last_status=?,last_error=NULL,updated_at=? WHERE id=?""",
            (completed_at, "completed" if status == "completed" else "failed", completed_at, source["id"]),
        )
    return {"batch": get_batch(batch_id, tenant_id=tenant_id), "items": list_batch_items(batch_id, tenant_id=tenant_id, page_size=500)["data"], "discovery": discovery}


def run_channel_pipeline(params: dict[str, Any]) -> dict[str, Any]:
    if params.get("dry_run"):
        return discover_channel(params)
    return collect_channel_batch(params)
