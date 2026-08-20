#!/usr/bin/env python3
"""Register generated CommercePilot Skills in workspace metadata tables."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_DB = ROOT / "data" / "workspace.db"
BUSINESS_DB = ROOT / "data" / "commercepilot.db"
SKILL_IDS = sorted(path.parent.name for path in (ROOT / "skills").glob("*/contract.json"))


def schema_hash(create_sql: str) -> str:
    normalized = " ".join(create_sql.strip().split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


def load_contract(skill_id: str) -> dict:
    return json.loads((ROOT / "skills" / skill_id / "contract.json").read_text(encoding="utf-8"))


def main() -> None:
    workspace = sqlite3.connect(WORKSPACE_DB)
    business = sqlite3.connect(BUSINESS_DB)
    try:
        workspace.execute("PRAGMA foreign_keys=ON")
        with workspace:
            for skill_id in SKILL_IDS:
                contract = load_contract(skill_id)
                workspace.execute(
                    """INSERT INTO _skills(id, name, version, status, skill_path, created_at, updated_at)
                       VALUES (?, ?, ?, 'active', ?, datetime('now'), datetime('now'))
                       ON CONFLICT(id) DO UPDATE SET
                         name=excluded.name, version=excluded.version, status='active',
                         skill_path=excluded.skill_path, updated_at=datetime('now')""",
                    (
                        skill_id,
                        contract["name"],
                        contract["version"],
                        f"skills/{skill_id}/SKILL.md",
                    ),
                )

                for table_name in contract.get("tables", []):
                    row = business.execute(
                        "SELECT sql FROM sqlite_master WHERE type='table' AND name=?",
                        (table_name,),
                    ).fetchone()
                    if not row or not row[0]:
                        raise RuntimeError(f"business table does not exist: {table_name}")
                    create_sql = row[0]
                    digest = schema_hash(create_sql)
                    existing = workspace.execute(
                        "SELECT schema_hash FROM _tables WHERE table_name=? AND skill_id=?",
                        (table_name, skill_id),
                    ).fetchone()
                    workspace.execute(
                        """INSERT INTO _tables(table_name, skill_id, schema_hash, create_sql, version)
                           VALUES (?, ?, ?, ?, 1)
                           ON CONFLICT(table_name, skill_id) DO UPDATE SET
                             schema_hash=excluded.schema_hash, create_sql=excluded.create_sql""",
                        (table_name, skill_id, digest, create_sql),
                    )
                    if existing is None:
                        workspace.execute(
                            """INSERT INTO _schema_versions(skill_id, table_name, description, migration_sql, rollback_sql)
                               VALUES (?, ?, ?, ?, NULL)""",
                            (
                                skill_id,
                                table_name,
                                "Register existing CommercePilot business table without recreating it",
                                f"-- External business table registered from commercepilot.db\n{create_sql};",
                            ),
                        )

                workspace.execute("DELETE FROM _task_types WHERE skill_id=?", (skill_id,))
                workspace.execute("DELETE FROM _ui_actions WHERE skill_id=?", (skill_id,))
                for order, action in enumerate(contract.get("actions", []), start=1):
                    mode = action["mode"]
                    schema_json = json.dumps(action["input_schema"], ensure_ascii=False, separators=(",", ":"))
                    if mode in {"async", "scheduled"}:
                        workspace.execute(
                            """INSERT INTO _task_types
                               (id, name, skill_id, param_schema, retry_policy, timeout_seconds)
                               VALUES (?, ?, ?, ?, ?, ?)""",
                            (
                                f"{skill_id}.{action['name']}",
                                action["label"],
                                skill_id,
                                schema_json,
                                json.dumps(contract.get("retry_policy", {"max_retries": 3}), separators=(",", ":")),
                                int(action.get("timeout_seconds") or contract.get("timeout_seconds", 300)),
                            ),
                        )
                    workspace.execute(
                        """INSERT INTO _ui_actions
                           (skill_id, table_name, action_name, action_type, param_schema, ui_label, ui_order)
                           VALUES (?, ?, ?, ?, ?, ?, ?)""",
                        (
                            skill_id,
                            contract.get("tables", [""])[0] if contract.get("tables") else "",
                            action["name"],
                            mode,
                            schema_json,
                            action["label"],
                            order,
                        ),
                    )
        print(f"registered_skills={len(SKILL_IDS)}")
        print(f"registered_tables={workspace.execute('SELECT COUNT(*) FROM _tables').fetchone()[0]}")
        print(f"task_types={workspace.execute('SELECT COUNT(*) FROM _task_types').fetchone()[0]}")
        print(f"ui_actions={workspace.execute('SELECT COUNT(*) FROM _ui_actions').fetchone()[0]}")
    finally:
        business.close()
        workspace.close()


if __name__ == "__main__":
    main()
