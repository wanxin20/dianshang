"""Run one real CLI portfolio analysis and persist the schema-valid result."""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import httpx


ROOT = Path(__file__).resolve().parent.parent
BACKEND = ROOT / "backend"
if str(BACKEND) not in sys.path:
    sys.path.insert(0, str(BACKEND))

from intelligence import validate_report


BASE = "http://127.0.0.1:5173/api/v1"


def main() -> None:
    started = time.perf_counter()
    response = httpx.post(
        f"{BASE}/skills/product-intelligence/execute",
        json={
            "action": "analyze_portfolio",
            "params": {
                "tenant_id": "demo",
                "analysis_type": "gap_analysis",
                "platforms": ["amazon"],
                "entity_ids": ["B0ABC123"],
                "competitor_ids": ["B0RIVAL123"],
                "question": "仅使用数据库中的演示记录生成简体中文报告；明确说明这是演示数据，不推断真实销量，给出可验证且需要人工审批的建议。",
            },
        },
        timeout=300,
    )
    response.raise_for_status()
    execution = response.json()
    if not execution.get("success"):
        raise RuntimeError(json.dumps(execution, ensure_ascii=False))
    envelope = execution.get("data") or {}
    report = envelope.get("result")
    if not isinstance(report, dict):
        raise RuntimeError("CLI did not return a report object")
    validate_report(report)
    saved = httpx.post(f"{BASE}/intelligence/reports", json=report, timeout=30)
    saved.raise_for_status()
    print(json.dumps({
        "status": "PASS",
        "execution_id": execution.get("execution_id"),
        "cli": envelope.get("cli"),
        "cost_usd": envelope.get("cost_usd"),
        "duration_ms": int((time.perf_counter() - started) * 1000),
        "report_id": report["report_id"],
        "evidence": len(report.get("evidence", [])),
        "analyses": len(report["analyses"]),
        "recommendations": len(report["recommendations"]),
        "executive_summary": report["executive_summary"],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
