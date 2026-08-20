"""Apply and seed the ecommerce_intelligence.v1.0 compatibility schema."""

from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
DATABASE = ROOT / "data" / "commercepilot.db"
MIGRATIONS = (
    ROOT / "data" / "migrations" / "002_intelligence_contract.sql",
    ROOT / "data" / "migrations" / "003_intelligence_cleanup.sql",
)
SCHEMA_VERSION = "ecommerce_intelligence.v1.0"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def migrate(connection: sqlite3.Connection) -> None:
    for migration in MIGRATIONS:
        connection.executescript(migration.read_text(encoding="utf-8"))


def seed(connection: sqlite3.Connection) -> None:
    timestamp = now_iso()
    products = [
        {
            "record_id": "owned-amazon-B0ABC123-black-m",
            "ownership": "owned", "platform": "amazon", "marketplace": "US", "country_code": "US", "currency": "USD",
            "entity_id": "B0ABC123", "variant_id": "black_m", "internal_sku": "SKU-001", "seller_id": "seller_001",
            "brand": "ExampleBrand", "category_l1": "Apparel", "category_l2": "Women", "category_l3": "Dresses",
            "product_name": "Women's Linen Dress", "listing_title": "Summer Linen Midi Dress", "material": "Linen blend",
            "fabric": "55% linen 45% viscose", "color": "Black", "size": "M", "cost_of_goods": 18.5,
            "source_system": "erp_demo", "data_source_type": "owned_api", "confidence": 1.0, "data_quality_status": "valid",
        },
        {
            "record_id": "competitor-amazon-B0RIVAL123-black-m",
            "ownership": "competitor", "platform": "amazon", "marketplace": "US", "country_code": "US", "currency": "USD",
            "entity_id": "B0RIVAL123", "variant_id": "black_m", "seller_id": "rival_seller_01", "brand": "RivalBrand",
            "category_l1": "Apparel", "category_l2": "Women", "category_l3": "Dresses",
            "product_name": "Competitor Linen Midi Dress", "listing_title": "Breathable Summer Linen Dress",
            "material": "Linen blend", "fabric": "50% linen 50% viscose", "composition": "50/50", "craft": "garment washed",
            "style": "minimal", "occasion": "office|vacation", "color": "Black", "size": "M", "variant_count": 18,
            "source_url": "https://example.com/competitor/B0RIVAL123", "data_source_type": "observed", "confidence": 0.95,
            "data_quality_status": "valid",
        },
    ]
    for product in products:
        connection.execute(
            """
            INSERT OR IGNORE INTO intelligence_products (
              record_id,tenant_id,ownership,schema_version,platform,marketplace,country_code,currency,entity_type,
              entity_id,variant_id,internal_sku,seller_id,brand,category_l1,category_l2,category_l3,product_name,
              listing_title,material,fabric,composition,craft,style,occasion,color,size,variant_count,cost_of_goods,
              source_url,source_system,collected_at,data_source_type,confidence,is_estimated,data_quality_status,
              raw_json,created_at,updated_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                product["record_id"], "demo", product["ownership"], SCHEMA_VERSION, product["platform"], product["marketplace"],
                product.get("country_code"), product.get("currency"), "product", product["entity_id"], product.get("variant_id"),
                product.get("internal_sku"), product.get("seller_id"), product.get("brand"), product.get("category_l1"),
                product.get("category_l2"), product.get("category_l3"), product["product_name"], product.get("listing_title"),
                product.get("material"), product.get("fabric"), product.get("composition"), product.get("craft"), product.get("style"),
                product.get("occasion"), product.get("color"), product.get("size"), product.get("variant_count"), product.get("cost_of_goods"),
                product.get("source_url"), product.get("source_system"), timestamp, product["data_source_type"], product["confidence"],
                0, product["data_quality_status"], json.dumps(product, ensure_ascii=False), timestamp, timestamp,
            ),
        )

    snapshots = [
        (
            "owned-funnel-amazon-B0ABC123-20260820", "owned", "owned_funnel", "amazon", "US", "B0ABC123", "black_m",
            {"impressions": 120000, "reach": 86000, "product_clicks": 6400, "ctr": 5.33, "pdp_views": 6100,
             "add_to_cart": 720, "atc_rate": 11.8, "checkout_started": 410, "orders": 286, "units_sold": 315,
             "cvr": 4.69, "gmv": 14025, "net_revenue": 12600, "aov": 49.04, "asp": 44.52,
             "new_customers": 240, "repeat_customers": 46, "repeat_purchase_rate": 16.08, "customer_ltv": 128},
            "USD", "owned_api", 1.0,
        ),
        (
            "competitor-market-amazon-B0RIVAL123-20260820", "competitor", "competitor_market", "amazon", "US", "B0RIVAL123", "black_m",
            {"rating_avg": 4.5, "review_count": 12800, "review_velocity_7d": 220, "sales_indicator": "10K+ bought",
             "category_rank": 132, "positive_keywords": ["flattering", "soft", "quality"],
             "negative_keywords": ["runs small", "thin", "wrinkles"], "market_position": "mid-premium",
             "core_usp": ["flattering fit", "easy care"], "competitor_type": "direct", "threat_level": "high"},
            "USD", "observed", 0.92,
        ),
    ]
    for record_id, ownership, snapshot_type, platform, marketplace, entity_id, variant_id, data, currency, source_type, confidence in snapshots:
        connection.execute(
            """
            INSERT OR IGNORE INTO intelligence_snapshots (
              record_id,tenant_id,ownership,snapshot_type,schema_version,platform,marketplace,entity_id,variant_id,
              snapshot_at,currency,data_json,collected_at,data_source_type,confidence,is_estimated,data_quality_status,created_at
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (record_id, "demo", ownership, snapshot_type, SCHEMA_VERSION, platform, marketplace, entity_id, variant_id,
             timestamp, currency, json.dumps(data, ensure_ascii=False), timestamp, source_type, confidence, 0, "valid", timestamp),
        )


def main() -> None:
    with sqlite3.connect(DATABASE, timeout=10) as connection:
        connection.execute("PRAGMA foreign_keys=ON")
        connection.execute("PRAGMA busy_timeout=5000")
        migrate(connection)
        seed(connection)
    print("ecommerce_intelligence.v1.0 migration applied")


if __name__ == "__main__":
    main()
