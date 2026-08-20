"""Run one bounded channel pipeline from the command line."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from crawler import run_channel_pipeline  # noqa: E402


parser = argparse.ArgumentParser()
parser.add_argument("channel")
parser.add_argument("entry_url")
parser.add_argument("--brand", default="SKYWORTH")
parser.add_argument("--ownership", default="owned", choices=["owned", "competitor"])
parser.add_argument("--marketplace", default="US")
parser.add_argument("--limit", type=int, default=5)
args = parser.parse_args()

try:
    result = run_channel_pipeline({
        "tenant_id": "demo", "channel": args.channel, "entry_url": args.entry_url,
        "brand": args.brand, "ownership": args.ownership, "marketplace": args.marketplace,
        "access_mode": "operator_controlled", "limit": args.limit, "rate_limit_per_minute": 6,
    })
    print(json.dumps({"batch": result["batch"], "items": result["items"]}, ensure_ascii=False))
except Exception as error:
    print(json.dumps({"channel": args.channel, "status": "request_failed", "error": str(error)}, ensure_ascii=False))
    raise
