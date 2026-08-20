"""Remove the eBay error-page row and mark its batch/item as failed."""

import sqlite3
from pathlib import Path


database = Path(__file__).resolve().parent.parent / "data" / "commercepilot.db"
batch_id = "crawl-batch-a2a8d6325a204b8a8e"
item_id = "crawl-item-756dea6f77074fd3b0"
product_id = "intel-competitor-7210078c6aba4f1c"
snapshot_id = "snapshot-690d54c88fc045fea859"
message = "页面返回错误或拦截内容: Error Page | eBay"
with sqlite3.connect(database) as connection:
    connection.execute("DELETE FROM intelligence_snapshots WHERE record_id=?", (snapshot_id,))
    connection.execute("DELETE FROM intelligence_products WHERE record_id=?", (product_id,))
    connection.execute(
        """UPDATE crawler_items SET status='failed',product_record_id=NULL,snapshot_record_id=NULL,error=?,updated_at=datetime('now')
           WHERE id=?""", (message, item_id),
    )
    connection.execute(
        """UPDATE crawler_batches SET status='failed',collected_count=0,failed_count=1,error=?,completed_at=datetime('now')
           WHERE id=?""", (message, batch_id),
    )
print({"cleaned_batch": batch_id, "status": "failed"})
