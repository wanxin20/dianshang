"""Correct marketplace recommendation rows found during the initial SKYWORTH smoke run."""

import sqlite3
from pathlib import Path


database = Path(__file__).resolve().parent.parent / "data" / "commercepilot.db"
fixes = [
    ("intel-owned-29540176fb4d441d", "snapshot-28a2abf679b34a5eb2d0", "crawl-item-2161a28d215a4e7bb3", "Supersonic"),
    ("intel-owned-e73f3eb2540643b1", "snapshot-7ff1cc3700664b7cbcfd", "crawl-item-cc85f20ef9c54a2baf", "onn"),
    ("intel-owned-4c498c8dacba4e87", "snapshot-6327eec4a71041308e09", "crawl-item-f5adacc4ca12408a9e", "VIZIO"),
]
with sqlite3.connect(database) as connection:
    for product_id, snapshot_id, item_id, brand in fixes:
        connection.execute(
            "UPDATE intelligence_products SET ownership='competitor',brand=?,updated_at=datetime('now') WHERE record_id=?",
            (brand, product_id),
        )
        connection.execute(
            "UPDATE intelligence_snapshots SET ownership='competitor',snapshot_type='competitor_listing' WHERE record_id=?",
            (snapshot_id,),
        )
        connection.execute("UPDATE crawler_items SET brand=?,updated_at=datetime('now') WHERE id=?", (brand, item_id))
    connection.execute(
        "UPDATE intelligence_products SET brand='SKYWORTH',updated_at=datetime('now') WHERE platform='walmart' AND ownership='owned' AND brand IS NULL"
    )
    rows = connection.execute(
        "SELECT ownership,brand,COUNT(1) FROM intelligence_products WHERE platform='walmart' GROUP BY ownership,brand ORDER BY ownership,brand"
    ).fetchall()
print(rows)
