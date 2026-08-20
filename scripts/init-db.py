#!/usr/bin/env python3
"""Initialize the workspace SQLite database with meta tables.

Usage:
    python3 scripts/init-db.py <workspace_path>
    python3 scripts/init-db.py /Users/gaoyan/my-workspace
"""

import sqlite3
import sys
from datetime import datetime, timezone


META_TABLES_SQL = """
-- Skill registry
CREATE TABLE IF NOT EXISTS _skills (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '1.0.0',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK(status IN ('active','disabled','error')),
  skill_path TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Table registry
CREATE TABLE IF NOT EXISTS _tables (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  schema_hash TEXT NOT NULL,
  create_sql TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(table_name, skill_id),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

-- Schema migration history
CREATE TABLE IF NOT EXISTS _schema_versions (
  version INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id TEXT,
  table_name TEXT,
  description TEXT NOT NULL,
  migration_sql TEXT NOT NULL,
  rollback_sql TEXT,
  applied_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

-- Skill key-value configuration
CREATE TABLE IF NOT EXISTS _skill_data (
  skill_id TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (skill_id, key),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

-- Task type registry: maps task_type -> target skill + param schema
CREATE TABLE IF NOT EXISTS _task_types (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  param_schema TEXT NOT NULL DEFAULT '{}',   -- JSON Schema for params
  retry_policy TEXT NOT NULL DEFAULT '{"max_retries":3,"backoff_multiplier":2}',
  timeout_seconds INTEGER NOT NULL DEFAULT 300,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

-- UI action registry: maps UI buttons/actions -> skill execution mode
CREATE TABLE IF NOT EXISTS _ui_actions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  skill_id TEXT NOT NULL,
  table_name TEXT NOT NULL DEFAULT '',
  action_name TEXT NOT NULL,
  action_type TEXT NOT NULL DEFAULT 'async'
    CHECK(action_type IN ('realtime','async','scheduled')),
  param_schema TEXT NOT NULL DEFAULT '{}',   -- JSON Schema for form fields
  ui_label TEXT NOT NULL,
  ui_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(skill_id, action_name),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

-- Task queue: the schedule center's job queue
CREATE TABLE IF NOT EXISTS _task_queue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_type TEXT NOT NULL,
  title TEXT NOT NULL,
  skill_id TEXT NOT NULL,
  params TEXT,                              -- JSON params
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK(status IN ('pending','queued','running','completed','failed','cancelled')),
  priority INTEGER NOT NULL DEFAULT 0,
  result TEXT,                              -- JSON result from skill
  error_message TEXT,
  created_by TEXT NOT NULL DEFAULT 'admin',
  scheduled_at TEXT,                        -- ISO8601, NULL = immediate
  started_at TEXT,
  completed_at TEXT,
  retry_count INTEGER NOT NULL DEFAULT 0,
  max_retries INTEGER NOT NULL DEFAULT 3,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Execution log: audit trail for skill executions
CREATE TABLE IF NOT EXISTS _execution_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER,
  skill_id TEXT NOT NULL,
  execution_id TEXT NOT NULL UNIQUE,
  trigger_source TEXT NOT NULL DEFAULT 'api'
    CHECK(trigger_source IN ('api','ui','scheduler','cli')),
  params TEXT,
  result TEXT,
  status TEXT NOT NULL CHECK(status IN ('started','completed','failed')),
  started_at TEXT NOT NULL,
  completed_at TEXT,
  duration_ms INTEGER,
  error TEXT,
  cli_name TEXT,
  cost_usd REAL,
  -- NOTE: created_at uses SQLite datetime('now') → "YYYY-MM-DD HH:MM:SS" format.
  -- Other timestamps (started_at, completed_at) are filled by backend/logger.py
  -- using the same format (datetime.now().strftime("%Y-%m-%d %H:%M:%S")).
  -- This differs from workspace.json and STATE.json which use ISO 8601
  -- (datetime.now().isoformat()). Keep consistent within the DB layer.
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (task_id) REFERENCES _task_queue(id),
  FOREIGN KEY (skill_id) REFERENCES _skills(id)
);

CREATE INDEX IF NOT EXISTS idx_execution_log_skill_time
  ON _execution_log(skill_id, started_at);
CREATE INDEX IF NOT EXISTS idx_execution_log_status
  ON _execution_log(status);
"""

PRAGMA_SQL = """
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
PRAGMA cache_size=-64000;
"""


def init_database(workspace_path: str) -> str:
    """Initialize the workspace database with meta tables."""
    db_path = f"{workspace_path}/data/workspace.db"

    conn = sqlite3.connect(db_path)
    try:
        # Set pragmas
        conn.executescript(PRAGMA_SQL)

        # Create meta tables
        conn.executescript(META_TABLES_SQL)

        # Record initial schema version
        now = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        conn.execute(
            "INSERT INTO _schema_versions (description, migration_sql, applied_at) "
            "VALUES (?, ?, ?)",
            ("Initial meta tables", META_TABLES_SQL, now),
        )

        conn.commit()
        return db_path
    finally:
        conn.close()


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 init-db.py <workspace_path>", file=sys.stderr)
        sys.exit(1)

    workspace_path = sys.argv[1].rstrip("/")
    db_path = init_database(workspace_path)

    print(f"✓ Database initialized: {db_path}")
    print("  Meta tables created: _skills, _tables, _schema_versions, _skill_data,")
    print("                        _task_types, _ui_actions, _task_queue, _execution_log")
    print("  WAL mode enabled, foreign keys ON")


if __name__ == "__main__":
    main()
