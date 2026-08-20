"""Print a compact verification report for channel batches and persisted intelligence data."""

import json
import sqlite3
from pathlib import Path


database = Path(__file__).resolve().parent.parent / "data" / "commercepilot.db"
connection = sqlite3.connect(database)
connection.row_factory = sqlite3.Row

report = {
    "source_columns": [row[1] for row in connection.execute("PRAGMA table_info(crawler_sources)")],
    "foreign_key_issues": [dict(row) for row in connection.execute("PRAGMA foreign_key_check")],
    "batch_status_by_channel": [dict(row) for row in connection.execute(
        """SELECT channel,status,COUNT(1) batches,SUM(discovered_count) discovered,SUM(collected_count) collected,
                  SUM(failed_count) failed,SUM(blocked_count) blocked
           FROM crawler_batches GROUP BY channel,status ORDER BY channel,status"""
    )],
    "products_by_platform_ownership_brand": [dict(row) for row in connection.execute(
        """SELECT platform,ownership,COALESCE(brand,'(missing)') brand,COUNT(1) products,
                  SUM(CASE WHEN source_url LIKE 'https://www.skyworthusa.com/%' OR UPPER(COALESCE(product_name,'')) LIKE '%SKYWORTH%' THEN 1 ELSE 0 END) skyworth_matches
           FROM intelligence_products GROUP BY platform,ownership,COALESCE(brand,'(missing)')
           ORDER BY platform,ownership,brand"""
    )],
    "latest_completed_batches": [dict(row) for row in connection.execute(
        """SELECT id,channel,brand,status,discovered_count,collected_count,failed_count,blocked_count
           FROM crawler_batches ORDER BY started_at DESC LIMIT 20"""
    )],
}
print(json.dumps(report, ensure_ascii=False, indent=2))
