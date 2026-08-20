from __future__ import annotations

import json
import sqlite3
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import server
from task_queue import Dispatcher, TaskQueue


class GatewayIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = TestClient(server.app)

    def test_health_overview_and_business_data(self):
        health = self.client.get("/api/v1/health")
        self.assertEqual(health.status_code, 200)
        self.assertTrue(health.json()["ok"])
        overview = self.client.get("/api/v1/overview")
        self.assertEqual(overview.status_code, 200)
        self.assertIn("products", overview.json()["metrics"])
        products = self.client.get("/api/v1/data/products", params={"page": 1, "page_size": 10})
        self.assertEqual(products.status_code, 200)
        self.assertIn("data", products.json())
        intelligence = self.client.get("/api/v1/intelligence/summary")
        self.assertEqual(intelligence.status_code, 200)
        self.assertEqual(intelligence.json()["schema_version"], "ecommerce_intelligence.v1.0")

    def test_registry_and_service_map_cover_runtime(self):
        response = self.client.get("/api/v1/skills/")
        self.assertEqual(response.status_code, 200)
        skill_ids = {item["id"] for item in response.json()["skills"]}
        self.assertEqual(skill_ids, {"product-intelligence", "official-data-sync", "content-publishing", "support-assistant", "task-scheduler"})
        service_map = json.loads((BACKEND / "service_map.json").read_text(encoding="utf-8"))
        with sqlite3.connect(ROOT / "data" / "commercepilot.db") as connection:
            tables = {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")}
        self.assertEqual(set(service_map), tables)

    def test_skill_bridge_executes_native_dry_run(self):
        response = self.client.post(
            "/api/v1/skills/product-intelligence/execute",
            json={
                "action": "collect_product",
                "params": {
                    "tenant_id": "demo",
                    "platform": "shopify",
                    "url": "https://shop.example.com/products/test-item",
                    "ownership": "competitor",
                    "access_mode": "operator_controlled",
                    "dry_run": True,
                },
            },
        )
        self.assertEqual(response.status_code, 200, response.text)
        self.assertTrue(response.json()["success"], response.json())
        self.assertEqual(response.json()["engine"], "native")

    def test_ten_channel_api_and_source_schema_have_no_permission_fields(self):
        response = self.client.get("/api/v1/crawler/channels")
        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["id"] for item in response.json()["data"]], [
            "amazon", "facebook", "ebay", "instagram", "walmart", "tiktok", "aliexpress", "google", "shopify", "youtube",
        ])
        with sqlite3.connect(ROOT / "data" / "commercepilot.db") as connection:
            columns = {row[1] for row in connection.execute("PRAGMA table_info(crawler_sources)")}
            self.assertNotIn("permission_basis", columns)
            self.assertNotIn("permission_reference", columns)
            self.assertIn("access_mode", columns)
            self.assertEqual(list(connection.execute("PRAGMA foreign_key_check")), [])

        dry_run = self.client.post("/api/v1/crawler/pipeline", json={
            "channel": "shopify", "entry_url": "https://shop.example.com/collections/all",
            "brand": "SKYWORTH", "ownership": "owned", "access_mode": "operator_controlled", "dry_run": True,
        })
        self.assertEqual(dry_run.status_code, 201, dry_run.text)
        self.assertTrue(dry_run.json()["dry_run"])
        self.assertEqual(dry_run.json()["plan"]["channel"], "shopify")

    def test_task_api_and_dispatcher_complete_workflow(self):
        response = self.client.post(
            "/api/v1/tasks/",
            json={"task_type": "stats", "title": "Phase 6 integration test", "skill_id": "task-scheduler", "params": {}, "priority": 1},
        )
        self.assertEqual(response.status_code, 201, response.text)
        task_id = int(response.json()["id"])
        try:
            result = Dispatcher().run_once(max_tasks=1)
            self.assertEqual(result["processed"], 1)
            self.assertEqual(result["completed"], 1, result)
            detail = self.client.get(f"/api/v1/tasks/{task_id}")
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.json()["status"], "completed")
        finally:
            with sqlite3.connect(ROOT / "data" / "workspace.db") as connection:
                connection.execute("DELETE FROM _task_queue WHERE id=? AND title='Phase 6 integration test'", (task_id,))
                connection.execute("DELETE FROM _skill_data WHERE skill_id='task-scheduler' AND key=?", (f"event:{task_id}",))

    def test_logs_and_sse_route_are_available(self):
        logs = self.client.get("/api/v1/logs/", params={"page": 1, "page_size": 5})
        self.assertEqual(logs.status_code, 200)
        self.assertIn("total", logs.json())
        routes = {route.path for route in server.app.routes}
        self.assertIn("/api/v1/events/stream", routes)

    def test_intelligence_product_and_snapshot_contract(self):
        record_id = "test-owned-contract-product"
        snapshot_id = "test-owned-contract-snapshot"
        product = {
            "record_id": record_id,
            "ownership": "owned",
            "platform": "amazon",
            "marketplace": "US",
            "entity_id": "TEST-CONTRACT-001",
            "internal_sku": "TEST-SKU-001",
            "product_name": "Contract Test Product",
            "currency": "USD",
            "data_source_type": "owned_api",
            "confidence": 1,
            "data_quality_status": "valid",
        }
        snapshot = {
            "record_id": snapshot_id,
            "ownership": "owned",
            "snapshot_type": "owned_funnel",
            "platform": "amazon",
            "marketplace": "US",
            "entity_id": "TEST-CONTRACT-001",
            "snapshot_at": "2026-08-20T00:00:00Z",
            "currency": "USD",
            "data": {"impressions": 100, "product_clicks": 10, "ctr": 10},
            "data_source_type": "owned_api",
            "confidence": 1,
            "data_quality_status": "valid",
        }
        try:
            created = self.client.post("/api/v1/intelligence/products", json=product)
            self.assertEqual(created.status_code, 201, created.text)
            self.assertEqual(created.json()["schema_version"], "ecommerce_intelligence.v1.0")
            observed = self.client.post("/api/v1/intelligence/snapshots", json=snapshot)
            self.assertEqual(observed.status_code, 201, observed.text)
            self.assertEqual(observed.json()["ctr"], 10)
            listing = self.client.get("/api/v1/intelligence/snapshots", params={"entity_id": "TEST-CONTRACT-001"})
            self.assertEqual(listing.status_code, 200)
            self.assertEqual(listing.json()["total"], 1)
        finally:
            with sqlite3.connect(ROOT / "data" / "commercepilot.db") as connection:
                connection.execute("DELETE FROM intelligence_snapshots WHERE record_id=?", (snapshot_id,))
                connection.execute("DELETE FROM intelligence_products WHERE record_id=?", (record_id,))

    def test_agent_report_schema_references_and_projection(self):
        report_id = "test-agent-report-v1"
        report = {
            "schema_version": "ecommerce_intelligence.v1.0",
            "report_id": report_id,
            "generated_at": "2026-08-20T00:00:00Z",
            "scope": {"analysis_type": "gap_analysis", "platforms": ["amazon"], "entity_ids": ["B0ABC123"], "competitor_ids": ["B0RIVAL123"]},
            "executive_summary": "自营商品转化基础稳定，竞品的公开评论证据显示尺码表达仍是优先验证方向。",
            "overall_confidence": 0.9,
            "data_quality_summary": {"records_used": 2, "observed_ratio": 1, "estimated_ratio": 0, "missing_critical_fields": [], "conflicts": []},
            "evidence": [{
                "evidence_id": "ev-1", "entity_id": "B0RIVAL123", "field_name": "negative_keywords",
                "value": ["runs small"], "source_type": "observed", "source_system": "public_listing",
                "collected_at": "2026-08-20T00:00:00Z", "confidence": 0.9, "is_estimated": False, "data_quality_status": "valid",
            }],
            "analyses": [{
                "analysis_id": "analysis-1", "module": "listing", "conclusion": "尺码信息存在可验证的表达机会。",
                "rationale": "公开评论出现尺码偏小关键词。", "evidence_ids": ["ev-1"], "confidence": 0.9, "impact": "high",
            }],
            "recommendations": [{
                "recommendation_id": "rec-1", "priority": "P1", "function": "listing", "action_type": "experiment",
                "title": "验证尺码说明", "action": "在商品详情页增加尺码说明并进行 A/B 测试。", "evidence_ids": ["ev-1"],
                "confidence": 0.9, "risk_level": "low", "approval_required": True, "automation_boundary": "human_review",
            }],
        }
        try:
            created = self.client.post("/api/v1/intelligence/reports", json=report)
            self.assertEqual(created.status_code, 201, created.text)
            detail = self.client.get(f"/api/v1/intelligence/reports/{report_id}")
            self.assertEqual(detail.status_code, 200)
            self.assertEqual(detail.json()["recommendations"][0]["recommendation_id"], "rec-1")
            recommendations = self.client.get("/api/v1/intelligence/recommendations", params={"report_id": report_id})
            self.assertEqual(recommendations.json()["total"], 1)

            invalid = json.loads(json.dumps(report))
            invalid["report_id"] = report_id + "-invalid"
            invalid["recommendations"][0]["evidence_ids"] = ["missing-evidence"]
            rejected = self.client.post("/api/v1/intelligence/reports", json=invalid)
            self.assertEqual(rejected.status_code, 422)
            self.assertIn("dangling evidence_ids", rejected.text)
        finally:
            with sqlite3.connect(ROOT / "data" / "commercepilot.db") as connection:
                connection.execute("PRAGMA foreign_keys=ON")
                connection.execute("DELETE FROM agent_analysis_reports WHERE report_id IN (?,?)", (report_id, report_id + "-invalid"))
                remaining = connection.execute(
                    "SELECT COUNT(*) FROM agent_recommendations WHERE report_id IN (?,?)",
                    (report_id, report_id + "-invalid"),
                ).fetchone()[0]
                self.assertEqual(remaining, 0)


if __name__ == "__main__":
    unittest.main(verbosity=2)
