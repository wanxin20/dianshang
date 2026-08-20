"""Backfill discovery-stage batch counters after introducing explicit entry failure counts."""

import sqlite3
from pathlib import Path


database = Path(__file__).resolve().parent.parent / "data" / "commercepilot.db"
with sqlite3.connect(database) as connection:
    blocked = connection.execute(
        "UPDATE crawler_batches SET blocked_count=1 WHERE status='blocked' AND blocked_count=0 AND discovered_count=0"
    ).rowcount
    failed = connection.execute(
        "UPDATE crawler_batches SET failed_count=1 WHERE status='failed' AND failed_count=0 AND discovered_count=0"
    ).rowcount
print({"blocked_backfilled": blocked, "failed_backfilled": failed})
