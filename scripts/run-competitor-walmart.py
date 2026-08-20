"""Collect bounded competitor TV portfolios from Walmart brand browse pages."""

from __future__ import annotations

import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from crawler import run_channel_pipeline  # noqa: E402


TARGETS = [
    ("TCL", "https://www.walmart.com/browse/electronics/tcl-tvs/3944_1060825_1939756_8664085"),
    ("Hisense", "https://www.walmart.com/browse/electronics/all-smart-tvs/hisense/3944_1060825_1236349_1229817/YnJhbmQ6SGlzZW5zZQieie"),
    ("Samsung", "https://www.walmart.com/browse/electronics/shop-tvs-by-brand/3944_1060825_1939756_7136694"),
    ("LG", "https://www.walmart.com/browse/electronics/lg-tvs/3944_1060825_1939756_9419691"),
    ("Sony", "https://www.walmart.com/browse/electronics/sony-tvs/sony/3944_1060825_1939756_5806570/YnJhbmQ6U29ueQieie"),
]


def main() -> None:
    results: list[dict[str, object]] = []
    for brand, entry_url in TARGETS:
        try:
            result = run_channel_pipeline({
                "tenant_id": "demo", "channel": "walmart", "entry_url": entry_url,
                "brand": brand, "ownership": "competitor", "marketplace": "US",
                "access_mode": "operator_controlled", "limit": 5, "rate_limit_per_minute": 12,
            })
            batch = result["batch"]
            row = {"brand": brand, "batch_id": batch["id"], "status": batch["status"],
                   "discovered": batch["discovered_count"], "collected": batch["collected_count"],
                   "failed": batch["failed_count"], "blocked": batch["blocked_count"]}
        except Exception as error:
            row = {"brand": brand, "status": "request_failed", "error": str(error)[:500]}
        results.append(row)
        print(json.dumps(row, ensure_ascii=False), flush=True)
    print(json.dumps({"results": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
