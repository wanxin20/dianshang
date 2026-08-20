"""Remove the two explicit intelligence demo brands; preserve all live crawler rows."""

import sqlite3
from pathlib import Path


database = Path(__file__).resolve().parent.parent / "data" / "commercepilot.db"
with sqlite3.connect(database) as connection:
    rows = connection.execute(
        "SELECT record_id,platform,marketplace,entity_id,source_url FROM intelligence_products WHERE brand IN ('ExampleBrand','RivalBrand')"
    ).fetchall()
    for record_id, platform, marketplace, entity_id, source_url in rows:
        connection.execute(
            "DELETE FROM intelligence_snapshots WHERE platform=? AND marketplace=? AND entity_id=? AND COALESCE(source_url,'')=COALESCE(?, '')",
            (platform, marketplace, entity_id, source_url),
        )
        connection.execute("DELETE FROM intelligence_products WHERE record_id=?", (record_id,))
print({"removed_demo_products": len(rows)})
