"""Run bounded live smoke batches for the nine non-Shopify SKYWORTH channels."""

from __future__ import annotations

import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from crawler import run_channel_pipeline  # noqa: E402


TARGETS = [
    ("amazon", "https://www.amazon.com/dp/B07T1DVBXG", "US", "owned"),
    ("facebook", "https://www.facebook.com/SkyworthGlobal", "GLOBAL", "owned"),
    ("ebay", "https://www.ebay.com/b/Skyworth-TVs/11071/bn_864381", "US", "owned"),
    ("instagram", "https://www.instagram.com/skyworthna/", "US", "owned"),
    ("walmart", "https://www.walmart.com/ip/5971945755", "US", "owned"),
    ("tiktok", "https://shop.tiktok.com/us/k/skyworth-official-store", "US", "owned"),
    ("aliexpress", "https://www.aliexpress.com/wholesale?SearchText=SKYWORTH+TV", "GLOBAL", "owned"),
    ("google", "https://www.google.com/search?q=SKYWORTH+TV", "US", "owned"),
    ("youtube", "https://www.youtube.com/@SKYWORTHGLOBAL", "GLOBAL", "owned"),
]


def main() -> None:
    results: list[dict[str, object]] = []
    for channel, entry_url, marketplace, ownership in TARGETS:
        try:
            result = run_channel_pipeline({
                "tenant_id": "demo", "channel": channel, "entry_url": entry_url,
                "brand": "SKYWORTH", "ownership": ownership, "marketplace": marketplace,
                "access_mode": "operator_controlled", "limit": 5, "rate_limit_per_minute": 6,
            })
            batch = result["batch"]
            results.append({
                "channel": channel, "batch_id": batch["id"], "status": batch["status"],
                "discovered": batch["discovered_count"], "collected": batch["collected_count"],
                "failed": batch["failed_count"], "blocked": batch["blocked_count"],
            })
        except Exception as error:
            results.append({"channel": channel, "status": "request_failed", "error": str(error)[:500]})
        print(json.dumps(results[-1], ensure_ascii=False), flush=True)
    print(json.dumps({"results": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
