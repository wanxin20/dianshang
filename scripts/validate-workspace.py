#!/usr/bin/env python3
"""Validate workspace integrity.

Checks:
  1. Required directories exist (data/, skills/, ui/, docs/, backend/)
  2. workspace.json is valid
  3. docs/STATE.json is valid
  4. data/workspace.db exists and has all meta tables
  5. skills/.registry.json matches _skills table

Usage:
    python3 scripts/validate-workspace.py <workspace_path>
"""

import json
import os
import sqlite3
import sys
from pathlib import Path


REQUIRED_DIRS = ["data", "skills", "ui", "docs", "backend"]
REQUIRED_FILES = ["workspace.json", "docs/STATE.json", "data/workspace.db"]
META_TABLES = [
    "_skills", "_tables", "_schema_versions", "_skill_data",
    "_task_types", "_ui_actions", "_task_queue", "_execution_log",
]

# Valid current_phase values in the 9-phase workflow (v3.2).
# Includes "completed" (terminal pseudo-phase). "init" is never a current_phase value.
VALID_PHASES = [
    "requirements", "design", "skill_creation",
    "ui_creation", "scheduler_creation", "integration",
    "verification", "retrospective", "completed",
]

# All 18 base components across 4 layers (v3.2: D9 skill_catalog_page added in v3.1)
EXPECTED_COMPONENTS = {
    "layer_a": ["metadata_registry", "db_migration_manager"],
    "layer_b": ["skill_interface", "skill_registry", "execution_context"],
    "layer_c": ["unified_api", "skill_bridge", "schedule_center", "notification_channel"],
    "layer_d": [
        "trigger_button", "task_form", "status_badge", "info_panel",
        "history_table", "ai_assistant_page", "card_generate_button",
        "log_viewer", "skill_catalog_page",
    ],
}


def check(message: str, condition: bool) -> bool:
    status = "✓" if condition else "✗"
    print(f"  {status} {message}")
    return condition


def validate(workspace_path: str) -> int:
    errors = 0
    root = Path(workspace_path)

    print(f"Validating workspace: {workspace_path}\n")

    # 1. Required directories
    print("1. Directory structure:")
    for d in REQUIRED_DIRS:
        path = root / d
        if not check(f"{d}/ exists", path.is_dir()):
            errors += 1

    # 2. Required files
    print("\n2. Required files:")
    for f in REQUIRED_FILES:
        path = root / f
        if not check(f, path.is_file()):
            errors += 1

    # 3. workspace.json
    print("\n3. workspace.json:")
    ws_json_path = root / "workspace.json"
    if ws_json_path.is_file():
        try:
            with open(ws_json_path, encoding="utf-8") as f:
                ws = json.load(f)
            check("'name' field present", "name" in ws)
            check("'backend' field present", "backend" in ws)
            check("'skills' array present", isinstance(ws.get("skills"), list))
            check("'browser_skills' array present", isinstance(ws.get("browser_skills"), list))
            check("'callable_skills' (optional) valid if present", ws.get("callable_skills") is None or isinstance(ws.get("callable_skills"), list))
            check("'ui' field present", "ui" in ws)
            # Detect deprecated design_style vs template_source conflict (v3.0→v3.2 migration)
            if "ui" in ws:
                ui = ws["ui"]
                design_style = ui.get("design_style")
                template_source = ui.get("template_source")
                if design_style is not None and template_source is not None:
                    check(
                        "ui.design_style (deprecated) should be null when template_source is set "
                        "— template_source is the v3.1+ authority",
                        False,
                    )
                else:
                    check("ui.design_style/template_source no conflict", True)
            check("'cli' field present", "cli" in ws)
            if "backend" in ws:
                check(
                    f"backend.type = '{ws['backend'].get('type')}'",
                    ws["backend"].get("type") in ("sqlite",),
                )
                check(
                    f"backend.framework = '{ws['backend'].get('framework', 'N/A')}'",
                    ws["backend"].get("framework") in ("fastapi", None),
                )
        except json.JSONDecodeError:
            check("valid JSON", False)
            errors += 1

    # 4. STATE.json
    print("\n4. docs/STATE.json:")
    state_path = root / "docs" / "STATE.json"
    if state_path.is_file():
        try:
            with open(state_path, encoding="utf-8") as f:
                state = json.load(f)
            check("'current_phase' present", "current_phase" in state)
            check("'phases' present", "phases" in state)
            check("'architecture' present", "architecture" in state)
            if "current_phase" in state:
                check(
                    f"current_phase = '{state['current_phase']}'",
                    state["current_phase"] in VALID_PHASES,
                )
            # Validate interop section
            if "architecture" in state:
                arch = state["architecture"]
                check("'interop' section present", "interop" in arch)
                check("'backend' section present", "backend" in arch)
                check("'skills' array present in architecture", isinstance(arch.get("skills"), list))
                check("'tables' array present in architecture", isinstance(arch.get("tables"), list))
                check("'ui' section present in architecture", "ui" in arch)
            # Validate cli section
            check("'cli' section present", "cli" in state)
            if "cli" in state:
                cli = state["cli"]
                check("'cli.available' is list", isinstance(cli.get("available"), list))
                check("'cli.healthy' present", "healthy" in cli)
            # Validate new state-machine fields
            if "project" in state:
                proj = state["project"]
                cf = proj.get("consecutive_failures")
                check("'project.consecutive_failures' is non-negative int", isinstance(cf, int) and cf >= 0)
            # Validate per-phase timestamps
            phase_statuses = []
            if "phases" in state:
                for pname, pdata in state["phases"].items():
                    if isinstance(pdata, dict):
                        check(f"  phases.{pname}.status valid", pdata.get("status") in ("pending", "in_progress", "completed"))
                        ia = pdata.get("interrupted_at")
                        check(f"  phases.{pname}.interrupted_at is ISO8601 or null", ia is None or isinstance(ia, str))
                        lcs = pdata.get("last_completed_step")
                        check(f"  phases.{pname}.last_completed_step is string/int or null", lcs is None or isinstance(lcs, (str, int)))
                        phase_statuses.append(pdata.get("status"))
                # Cross-phase consistency: at most one phase in_progress
                in_progress_count = sum(1 for s in phase_statuses if s == "in_progress")
                check(f"at most 1 phase in_progress (found {in_progress_count})", in_progress_count <= 1)
                # completed pseudo-phase can only be completed when retrospective is completed
                completed_phase = state["phases"].get("completed", {})
                retrospective_phase = state["phases"].get("retrospective", {})
                if completed_phase.get("status") == "completed":
                    check("phases.completed only set when retrospective is completed",
                          retrospective_phase.get("status") == "completed")
            # Validate verification section
            if "verification" in state:
                ver = state["verification"]
                check("'skill_tests' in verification", isinstance(ver.get("skill_tests"), list))
                check("'ui_tests' in verification", isinstance(ver.get("ui_tests"), list))
            else:
                check("'verification' section present (optional)", True)  # not required early in project
            # Validate audit_log and experiences_applied
            check("'audit_log' array present", isinstance(state.get("audit_log"), list))
            check("'experiences_applied' array present (optional)", state.get("experiences_applied") is None or isinstance(state.get("experiences_applied"), list))
            # Validate components tracking
            if "components" in state:
                comp = state["components"]
                total = 0
                tracked = 0
                for layer, comps in EXPECTED_COMPONENTS.items():
                    if layer in comp:
                        for c in comps:
                            total += 1
                            if comp[layer].get(c):
                                tracked += 1
                if total > 0:
                    check(f"base components: {tracked}/{total} generated", True)
            else:
                check("'components' tracking present", False)
                errors += 1
        except json.JSONDecodeError:
            check("valid JSON", False)
            errors += 1

    # 5. Database
    print("\n5. data/workspace.db:")
    db_path = root / "data" / "workspace.db"
    if db_path.is_file():
        try:
            conn = sqlite3.connect(str(db_path))
            cursor = conn.cursor()
            for table in META_TABLES:
                try:
                    cursor.execute(f"SELECT 1 FROM {table} LIMIT 1")
                    check(f"meta table '{table}' exists", True)
                except sqlite3.OperationalError:
                    check(f"meta table '{table}' exists", False)
                    errors += 1
            conn.close()
        except sqlite3.Error:
            check("valid SQLite database", False)
            errors += 1

    # 6. skills/.registry.json
    print("\n6. skills/.registry.json:")
    reg_path = root / "skills" / ".registry.json"
    if reg_path.is_file():
        try:
            with open(reg_path, encoding="utf-8") as f:
                reg = json.load(f)
            check("'skills' array present", isinstance(reg.get("skills"), list))
            if isinstance(reg.get("skills"), list):
                check(f"{len(reg['skills'])} skill(s) registered", True)
                for s in reg["skills"]:
                    skill_path = root / s.get("path", "")
                    check(
                        f"  {s.get('id', '?')}: SKILL.md exists",
                        skill_path.is_file(),
                    )
                    # Also check for contract.json if present
                    contract_path = skill_path.parent / "contract.json"
                    if contract_path.is_file():
                        check(
                            f"  {s.get('id', '?')}: contract.json exists",
                            True,
                        )
                        # Validate callable_skills if present (chat-mode skills)
                        try:
                            with open(contract_path, encoding="utf-8") as cf:
                                contract = json.load(cf)
                            cs = contract.get("callable_skills")
                            if cs is not None:
                                check(
                                    f"  {s.get('id', '?')}: callable_skills is valid list ({len(cs)} skills)",
                                    isinstance(cs, list),
                                )
                        except Exception:
                            pass
        except json.JSONDecodeError:
            check("valid JSON", False)
            errors += 1
    else:
        print("  - No skills registered yet (skip)")

    # 7. backend/server.py (if exists)
    print("\n7. backend/server.py:")
    backend_path = root / "backend" / "server.py"
    check(
        "backend server exists",
        backend_path.is_file(),
    )

    # 8. Cross-file consistency: STATE.json vs workspace.json
    print("\n8. Cross-file consistency (STATE.json ↔ workspace.json):")
    state_path = root / "docs" / "STATE.json"
    ws_json_path = root / "workspace.json"
    if state_path.is_file() and ws_json_path.is_file():
        try:
            with open(state_path, encoding="utf-8") as f:
                state = json.load(f)
            with open(ws_json_path, encoding="utf-8") as f:
                ws = json.load(f)

            # 8a. CLI consistency
            state_cli = state.get("cli", {})
            ws_cli = ws.get("cli", {})
            check(
                "cli.available matches between STATE.json and workspace.json",
                state_cli.get("available") == ws_cli.get("available"),
            )
            check(
                "cli.default matches between STATE.json and workspace.json",
                state_cli.get("default") == ws_cli.get("default"),
            )
            check(
                "cli.healthy matches between STATE.json and workspace.json",
                state_cli.get("healthy") == ws_cli.get("healthy"),
            )

            # 8b. template_source consistency
            state_ui = state.get("architecture", {}).get("ui", {})
            ws_ui = ws.get("ui", {})
            state_ts = state_ui.get("template_source")
            ws_ts = ws_ui.get("template_source")
            check(
                "template_source matches (STATE.json vs workspace.json)",
                state_ts == ws_ts,
            )

            # 8c. backend port consistency
            state_backend = state.get("architecture", {}).get("backend", {})
            ws_backend = ws.get("backend", {})
            state_port = state_backend.get("port")
            ws_port = ws_backend.get("port")
            if state_port is not None and ws_port is not None:
                check(
                    f"backend.port matches ({state_port} vs {ws_port})",
                    state_port == ws_port,
                )
        except Exception as e:
            check(f"cross-file validation ran without error ({e})", False)

    # 9. Skill-level experiences validation (cross-project)
    # In generated workspaces this script is copied into the project, while the
    # cross-project experience store remains in the installed ai-native-build Skill.
    installed_skill_dir = Path.home() / ".codex" / "skills" / "ai-native-build"
    local_skill_dir = Path(__file__).resolve().parent.parent
    skill_dir = installed_skill_dir if (installed_skill_dir / "experiences" / "experiences.json").is_file() else local_skill_dir
    errors += validate_experiences(str(skill_dir))

    # Summary
    print(f"\n{'=' * 40}")
    if errors == 0:
        print("✓ Workspace is valid!")
    else:
        print(f"✗ {errors} validation error(s) found")
    return errors


def validate_experiences(skill_dir: str) -> int:
    """Validate the skill-level experiences/experiences.json file.

    This is a cross-project validation — the experiences file lives in the
    ai-native-build skill directory, not in individual project directories.
    """
    errors = 0
    exp_path = Path(skill_dir) / "experiences" / "experiences.json"

    print(f"\nValidating experiences: {exp_path}\n")

    # 1. File existence
    if not check("experiences/experiences.json exists", exp_path.is_file()):
        print("  → Run: mkdir -p <skill_dir>/experiences && python3 -c \"import json; open('<skill_dir>/experiences/experiences.json','w').write(json.dumps({'version':'1.0.0','created_at':'','stats':{'total':0,'resolved':0,'unresolved':0},'entries':[]}))\"")
        return 1

    # 2. Valid JSON
    try:
        with open(exp_path, encoding="utf-8") as f:
            exp = json.load(f)
    except json.JSONDecodeError as e:
        check(f"valid JSON ({e})", False)
        return 1

    # 3. Required top-level fields
    check("'version' field present", "version" in exp)
    check("'entries' array present", isinstance(exp.get("entries"), list))
    check("'stats' object present", isinstance(exp.get("stats"), dict))

    # 4. Stats consistency
    entries = exp.get("entries", [])
    stats = exp.get("stats", {})
    if isinstance(entries, list) and isinstance(stats, dict):
        actual_total = len(entries)
        stated_total = stats.get("total", -1)
        check(
            f"stats.total ({stated_total}) matches entries count ({actual_total})",
            stated_total == actual_total,
        )
        if stated_total != actual_total:
            errors += 1

        # 5. Validate entry structure
        required_fields = ["id", "type", "severity", "phase", "title", "problem",
                          "is_skill_gap", "is_model_error", "occurrences", "resolved"]
        valid_types = {"skill_gap", "model_error", "debug_issue", "incompleteness",
                       "gate_rejection", "cli_error"}
        valid_severities = {"critical", "high", "medium", "low"}
        # ★ 注意：此 valid_phases 不含 "completed"（终端伪阶段不应产生经验）和 "init"（自动完成的预处理阶段）。
        # 与模块级 VALID_PHASES（含 "completed"）不同——后者用于 STATE.json.current_phase 验证。
        valid_phases = {"requirements", "design", "skill_creation", "ui_creation",
                        "scheduler_creation", "integration", "verification", "retrospective"}

        entry_errors = 0
        for i, entry in enumerate(entries):
            for field in required_fields:
                if field not in entry:
                    entry_errors += 1
                    if entry_errors <= 3:  # cap error output
                        check(f"entry[{i}] ({entry.get('id', '?')}): '{field}' missing", False)
            if entry.get("type") not in valid_types:
                entry_errors += 1
                check(f"entry[{i}] ({entry.get('id', '?')}): invalid type '{entry.get('type')}'", False)
            if entry.get("severity") not in valid_severities:
                entry_errors += 1
                check(f"entry[{i}] ({entry.get('id', '?')}): invalid severity '{entry.get('severity')}'", False)
            if entry.get("phase") not in valid_phases:
                entry_errors += 1
                check(f"entry[{i}] ({entry.get('id', '?')}): invalid phase '{entry.get('phase')}'", False)

        if entry_errors == 0:
            check(f"all {actual_total} entries have valid structure", True)
        else:
            check(f"all entries valid ({entry_errors} issue(s))", False)
            errors += entry_errors

        # 6. Duplicate ID check
        ids = [e.get("id") for e in entries if isinstance(e, dict)]
        dupes = [id for id in ids if ids.count(id) > 1]
        if dupes:
            check(f"no duplicate entry IDs (found: {list(set(dupes))})", False)
            errors += 1
        else:
            check("no duplicate entry IDs", True)

    return errors


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print("Usage: python3 validate-workspace.py <workspace_path>", file=sys.stderr)
        sys.exit(1)

    sys.exit(validate(sys.argv[1]))
