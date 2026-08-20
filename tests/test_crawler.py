"""Crawler policy and persistence tests."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

import crawler
from intelligence import connect


class CrawlerTests(unittest.TestCase):
    def test_private_and_cleartext_targets_are_rejected(self) -> None:
        with self.assertRaisesRegex(ValueError, "HTTPS"):
            crawler.normalize_public_url("http://example.com/product")
        with self.assertRaisesRegex(ValueError, "内网"):
            crawler.normalize_public_url("https://127.0.0.1/product")

    def test_operator_controls_runtime_scope_without_permission_fields(self) -> None:
        crawler.validate_access_mode("operator_controlled")
        with self.assertRaisesRegex(ValueError, "access_mode"):
            crawler.validate_access_mode("unknown")

    def test_channel_catalog_is_exactly_the_image_defined_ten(self) -> None:
        result = crawler.list_channels()
        self.assertEqual(result["total"], 10)
        self.assertEqual(
            [item["id"] for item in result["data"]],
            ["amazon", "facebook", "ebay", "instagram", "walmart", "tiktok", "aliexpress", "google", "shopify", "youtube"],
        )

    def test_discovery_persists_batch_and_items(self) -> None:
        entry_url = "https://channel-test.example/collections/all"
        fake = {
            "channel": "shopify", "entryUrl": entry_url, "parserVersion": "test-v1",
            "items": [
                {"channel": "shopify", "entityType": "product", "url": "https://channel-test.example/products/tv-1", "title": "SKYWORTH TV 1"},
                {"channel": "shopify", "entityType": "product", "url": "https://channel-test.example/products/tv-2", "title": "SKYWORTH TV 2"},
            ],
        }
        result = None
        try:
            with patch.object(crawler, "_run_channel_worker", return_value=fake):
                result = crawler.discover_channel({
                    "tenant_id": "demo", "channel": "shopify", "entry_url": entry_url, "brand": "SKYWORTH",
                    "ownership": "owned", "marketplace": "US", "access_mode": "operator_controlled", "limit": 20,
                })
            self.assertEqual(result["batch"]["discovered_count"], 2)
            self.assertEqual(len(result["items"]), 2)
            self.assertTrue(all(item["status"] == "discovered" for item in result["items"]))
        finally:
            if result:
                with connect() as connection:
                    connection.execute("DELETE FROM crawler_batches WHERE id=?", (result["batch"]["id"],))
                    connection.execute("DELETE FROM crawler_sources WHERE domain='channel-test.example'")

    def test_dry_run_exposes_safe_collection_plan(self) -> None:
        result = crawler.collect_product_page({
            "tenant_id": "demo",
            "url": "https://catalog.example.com/products/tv-1",
            "ownership": "own",
            "platform": "generic",
            "marketplace": "US",
            "access_mode": "owned_site",
            "dry_run": True,
        })
        self.assertTrue(result["dry_run"])
        self.assertEqual(result["plan"]["robots_policy"], "fail_closed")
        self.assertFalse(result["plan"]["login_or_captcha_bypass"])

    def test_operator_browser_channels_use_playwright_plan(self) -> None:
        self.assertEqual(crawler.resolve_collector_engine("amazon", "operator_controlled"), "crawlee-playwright")
        self.assertEqual(crawler.resolve_collector_engine("shopify", "operator_controlled"), "crawlee-cheerio")
        self.assertEqual(crawler.resolve_collector_engine("amazon", "operator_controlled", "crawlee-cheerio"), "crawlee-cheerio")
        result = crawler.discover_channel({
            "tenant_id": "demo",
            "channel": "amazon",
            "entry_url": "https://www.amazon.com/s?k=SKYWORTH+TV",
            "access_mode": "operator_controlled",
            "dry_run": True,
        })
        self.assertEqual(result["plan"]["engine"], "crawlee-playwright")
        self.assertEqual(result["plan"]["robots_policy"], "operator_recorded")
        self.assertTrue(result["plan"]["headed_browser"])
        self.assertFalse(result["plan"]["login_or_captcha_bypass"])
        self.assertIn("cdp_url", result["plan"]["operator_browser"])

    def test_collected_snapshot_is_mapped_to_intelligence_contract(self) -> None:
        url = "https://catalog-test.example/products/skyworth-tv-test"
        fake_snapshot = {
            "platform": "generic",
            "externalId": "SKYWORTH-TV-TEST",
            "url": url,
            "ownership": "own",
            "title": "SKYWORTH Test TV",
            "brand": "SKYWORTH",
            "currency": "USD",
            "price": 499.0,
            "availability": "instock",
            "imageUrl": "https://catalog-test.example/tv.jpg",
            "raw": {"parser": "test"},
            "metrics": [],
            "observedAt": "2026-08-20T08:00:00+00:00",
        }
        result = None
        try:
            with patch.object(crawler, "_run_crawlee", return_value=fake_snapshot):
                result = crawler.collect_product_page({
                    "tenant_id": "demo",
                    "url": url,
                    "ownership": "own",
                    "platform": "generic",
                    "marketplace": "US",
                    "source_name": "Crawler contract test",
                    "access_mode": "owned_site",
                })
            self.assertEqual(result["run"]["status"], "completed")
            self.assertEqual(result["product"]["ownership"], "owned")
            self.assertEqual(result["product"]["product_name"], "SKYWORTH Test TV")
            self.assertEqual(result["snapshot"]["price"], 499.0)
            self.assertEqual(result["snapshot"]["data_source_type"], "observed")
        finally:
            with connect() as connection:
                connection.execute("DELETE FROM intelligence_snapshots WHERE source_url=?", (url,))
                connection.execute("DELETE FROM intelligence_products WHERE source_url=?", (url,))
                connection.execute("DELETE FROM crawler_runs WHERE url=?", (url,))
                connection.execute("DELETE FROM crawler_sources WHERE domain='catalog-test.example'")


if __name__ == "__main__":
    unittest.main()
