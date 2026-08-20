"""Phase 3 contract, routing and boundary tests for every generated Skill."""

from __future__ import annotations

import importlib.util
import json
import unittest
from pathlib import Path

from jsonschema import Draft202012Validator


ROOT = Path(__file__).resolve().parent.parent


def load_contract(skill_id: str) -> dict:
    return json.loads((ROOT / "skills" / skill_id / "contract.json").read_text(encoding="utf-8"))


def load_execute(skill_id: str):
    path = ROOT / "skills" / skill_id / "execute.py"
    spec = importlib.util.spec_from_file_location(skill_id.replace("-", "_"), path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot import {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.execute


class SkillContractMixin:
    skill_id = ""
    sample_action = ""
    sample_params: dict = {}

    def test_contract_and_action_schemas_are_valid(self):
        contract = load_contract(self.skill_id)
        self.assertEqual(contract["skill_id"], self.skill_id)
        self.assertGreaterEqual(len(contract["actions"]), 3)
        self.assertIn(contract["default_action"], {item["name"] for item in contract["actions"]})
        for action in contract["actions"]:
            self.assertIn(action["execution_engine"], {"sqlite3", "native", "cli"})
            self.assertIn(action["mode"], {"realtime", "async", "scheduled", "chat"})
            Draft202012Validator.check_schema(action["input_schema"])
            Draft202012Validator.check_schema(action["output_schema"])

    def test_native_dry_run_returns_audited_success(self):
        result = load_execute(self.skill_id)({"action": self.sample_action, "params": dict(self.sample_params)})
        self.assertTrue(result["success"], result)
        self.assertEqual(result["engine"], "native")
        self.assertTrue(result["execution_id"].startswith("exec_"))
        self.assertGreaterEqual(result["duration_ms"], 0)

    def test_missing_required_field_is_rejected(self):
        result = load_execute(self.skill_id)({"action": self.sample_action, "params": {}})
        self.assertFalse(result["success"])
        self.assertEqual(result["code"], "VALIDATION_ERROR")

    def test_unknown_action_is_rejected(self):
        result = load_execute(self.skill_id)({"action": "does_not_exist", "params": {}})
        self.assertFalse(result["success"])
        self.assertEqual(result["code"], "UNKNOWN_ACTION")


class ProductIntelligenceTests(SkillContractMixin, unittest.TestCase):
    skill_id = "product-intelligence"
    sample_action = "collect_product"
    sample_params = {
        "tenant_id": "demo",
        "platform": "shopify",
        "url": "https://shop.example.com/products/test-item",
        "ownership": "competitor",
        "access_mode": "operator_controlled",
        "dry_run": True,
    }

    def test_v1_contract_product_dry_run(self):
        result = load_execute(self.skill_id)({
            "action": "ingest_contract_product",
            "params": {
                "tenant_id": "demo",
                "product": {
                    "ownership": "owned",
                    "platform": "amazon",
                    "marketplace": "US",
                    "entity_id": "TEST-DRY-RUN",
                    "product_name": "Dry-run contract product",
                },
                "dry_run": True,
            },
        })
        self.assertTrue(result["success"], result)
        self.assertEqual(result["data"]["schema_version"], "ecommerce_intelligence.v1.0")

    def test_portfolio_analysis_uses_source_schema(self):
        contract = load_contract(self.skill_id)
        action = next(item for item in contract["actions"] if item["name"] == "analyze_portfolio")
        self.assertEqual(action["output_schema_file"], "资料/Agent分析输出Schema.json")
        self.assertTrue((ROOT / action["output_schema_file"]).exists())


class OfficialDataSyncTests(SkillContractMixin, unittest.TestCase):
    skill_id = "official-data-sync"
    sample_action = "validate_connection"
    sample_params = {
        "tenant_id": "demo",
        "connection_id": "demo-mock-facebook",
        "resources": ["content"],
        "dry_run": True,
    }


class ContentPublishingTests(SkillContractMixin, unittest.TestCase):
    skill_id = "content-publishing"
    sample_action = "publish_content"
    sample_params = {
        "tenant_id": "demo",
        "platform": "facebook",
        "content": "新品保温杯演练内容",
        "dry_run": True,
        "preview_request": True,
    }


class SupportAssistantTests(SkillContractMixin, unittest.TestCase):
    skill_id = "support-assistant"
    sample_action = "answer"
    sample_params = {
        "tenant_id": "demo",
        "question": "这个杯子可以放洗碗机吗？",
        "channel": "web",
        "dry_run": True,
    }


class RuntimeAuditTests(unittest.TestCase):
    def test_source_schema_local_refs_can_be_inlined_for_cli(self):
        from skills.runtime import inline_local_schema_refs

        source_schema = json.loads((ROOT / "资料" / "Agent分析输出Schema.json").read_text(encoding="utf-8"))
        source_schema.pop("$schema", None)
        cli_schema = inline_local_schema_refs(source_schema)
        serialized = json.dumps(cli_schema, ensure_ascii=False)

        self.assertNotIn('"$defs"', serialized)
        self.assertNotIn('"$ref"', serialized)
        self.assertIn("executive_summary", cli_schema["properties"])

    def test_cli_cost_and_name_are_preserved(self):
        from skills import runtime

        execution_id = "test_cli_cost_" + __import__("uuid").uuid4().hex[:12]
        runtime._log_started(execution_id, "product-intelligence", {"test": True}, None)
        runtime._log_finished(
            execution_id,
            {"ok": True},
            123,
            success=True,
            engine="cli",
            cli_name="claude",
            cost_usd=0.316042,
        )
        with __import__("sqlite3").connect(runtime.WORKSPACE_DB) as connection:
            row = connection.execute(
                "SELECT cli_name, cost_usd, duration_ms FROM _execution_log WHERE execution_id=?",
                (execution_id,),
            ).fetchone()
        self.assertEqual(row, ("claude", 0.316042, 123))


if __name__ == "__main__":
    unittest.main(verbosity=2)
