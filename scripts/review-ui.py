"""Phase 4.5 static UI completeness review."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "ui" / "admin" / "src"

pages = {
    "/overview": SRC / "features" / "overview" / "OverviewPage.tsx",
    "/products": SRC / "features" / "products" / "ProductsPage.tsx",
    "/competitors": SRC / "features" / "competitors" / "CompetitorsPage.tsx",
    "/analysis": SRC / "features" / "analysis" / "AnalysisPage.tsx",
    "/automation": SRC / "features" / "automation" / "AutomationPage.tsx",
    "/sync": SRC / "features" / "sync" / "SyncPage.tsx",
    "/support": SRC / "features" / "support" / "AIAssistantPage.tsx",
    "/connections": SRC / "features" / "connections" / "ConnectionsPage.tsx",
    "/tasks": SRC / "features" / "tasks" / "TasksPage.tsx",
    "/skills": SRC / "features" / "skills" / "SkillCatalogPage.tsx",
    "/audit": SRC / "features" / "audit" / "ExecutionLogPage.tsx",
}

components = {
    "DataTable": SRC / "components" / "DataTable.tsx",
    "FormModal": SRC / "components" / "FormModal.tsx",
    "SummaryCard": SRC / "components" / "SummaryCard.tsx",
    "ErrorBoundary": SRC / "components" / "ErrorBoundary.tsx",
    "LoadingSpinner": SRC / "components" / "LoadingSpinner.tsx",
    "D1 SkillTriggerButton": SRC / "components" / "skills" / "SkillTriggerButton.tsx",
    "D2 TaskSubmitForm": SRC / "components" / "skills" / "TaskSubmitForm.tsx",
    "D3 TaskStatusBadge": SRC / "components" / "skills" / "TaskStatusBadge.tsx",
    "D4 SkillInfoPanel": SRC / "components" / "skills" / "SkillInfoPanel.tsx",
    "D5 TaskHistoryTable": SRC / "components" / "skills" / "TaskHistoryTable.tsx",
    "D6 AIAssistantPage": pages["/support"],
    "D7 CardGenerateButton": SRC / "components" / "skills" / "CardGenerateButton.tsx",
    "D8 ExecutionLogPage": pages["/audit"],
    "D9 SkillCatalogPage": pages["/skills"],
}

matrix = {
    "/products": ["新增自营商品", "DataTable", "编辑", "删除", "SkillTriggerButton", "导出数据合同"],
    "/competitors": ["新增竞品", "新增市场快照", "采集公开页面", "DataTable", "SkillTriggerButton", "移除"],
    "/analysis": ["生成 Agent 报告", "DataTable", "建议与审批边界", "查看"],
    "/automation": ["新建内容", "DataTable", "编辑", "删除", "SkillTriggerButton", "批量", "导出"],
    "/sync": ["新建批次", "周期监控", "DataTable", "发现入口 URL", "crawlerApi", "渠道批次"],
    "/connections": ["新增渠道入口", "DataTable", "每批最多发现", "每分钟最大请求数", "停用", "crawlerApi"],
    "/tasks": ["新建任务", "TaskHistoryTable", "重试", "取消", "导出"],
}

checks: list[dict[str, object]] = []


def add(name: str, passed: bool, detail: str) -> None:
    checks.append({"name": name, "passed": passed, "detail": detail})


app_text = (SRC / "App.tsx").read_text(encoding="utf-8")
for path, file in pages.items():
    add(f"page:{path}", file.exists() and f'path="{path}"' in app_text, str(file.relative_to(ROOT)))

for name, file in components.items():
    add(f"component:{name}", file.exists() and file.stat().st_size > 100, str(file.relative_to(ROOT)))

add("routing:ErrorBoundary", "<ErrorBoundary>" in app_text and "<Suspense" in app_text, "all route elements use Page wrapper")
styles_text = (SRC / "styles" / "index.css").read_text(encoding="utf-8")
add("layout:global-page-frame", 'className="page-frame"' in app_text and ".page-frame" in styles_text and "clamp(28px" in styles_text, "all routes use explicit responsive content padding")
client_text = (SRC / "api" / "client.ts").read_text(encoding="utf-8")
add("api:/api/v1", "'/api/v1'" in client_text and "EventSource" in client_text, "unified client and SSE")
add("api:public-crawler", "crawlerApi" in client_text and all(path in client_text for path in ("/crawler/channels", "/crawler/sources", "/crawler/batches", "/crawler/pipeline")), "ten-channel catalog, source, batch and pipeline APIs")
overview_text = pages["/overview"].read_text(encoding="utf-8")
add("overview:all-module-navigation", all(f"to: '{path}'" in overview_text for path in pages if path != "/overview"), "10 module quick links")
add("data-contract:agent-schema", "Agent分析输出Schema.json" in (ROOT / "skills" / "product-intelligence" / "contract.json").read_text(encoding="utf-8"), "CLI output uses source JSON Schema")
skill_page_text = pages["/skills"].read_text(encoding="utf-8")
skill_glyph_text = (SRC / "components" / "skills" / "SkillGlyph.tsx").read_text(encoding="utf-8")
add("skills:svg-glyphs", "<SkillGlyph" in skill_page_text and skill_glyph_text.count("<svg") >= 6 and not any(icon in skill_page_text for icon in ("📦", "🔄", "🚀", "💬")), "five branded SVG glyphs plus fallback; no emoji icons")

for path, markers in matrix.items():
    text = pages[path].read_text(encoding="utf-8")
    missing = [marker for marker in markers if marker not in text]
    add(f"button-matrix:{path}", not missing, "complete" if not missing else f"missing: {', '.join(missing)}")

failed = [item for item in checks if not item["passed"]]
print(json.dumps({"status": "PASS" if not failed else "FAIL", "checks": len(checks), "passed": len(checks) - len(failed), "failed": failed}, ensure_ascii=False, indent=2))
raise SystemExit(1 if failed else 0)
