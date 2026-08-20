"""Shared execution runtime for CommercePilot workspace skills.

The runtime keeps Skill entry points small and consistent. Native actions reuse the
existing Fastify business API; CLI actions delegate reasoning to the configured
local AI CLI. Every invocation is validated against contract.json and recorded in
workspace.db.
"""

from __future__ import annotations

import json
import os
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any, Callable


WORKSPACE_ROOT = Path(__file__).resolve().parent.parent
WORKSPACE_DB = WORKSPACE_ROOT / "data" / "workspace.db"
LEGACY_BASE_URL = os.environ.get("COMMERCEPILOT_LEGACY_URL", "http://127.0.0.1:3210").rstrip("/")
NativeHandler = Callable[[dict[str, Any]], Any]


class ContractError(ValueError):
    """Raised when a programmatic Skill request violates its contract."""


def inline_local_schema_refs(schema: dict[str, Any]) -> dict[str, Any]:
    """Expand local $defs references for CLIs that stall on nested reference decoding."""
    definitions = schema.get("$defs", {})

    def expand(value: Any, stack: tuple[str, ...] = ()) -> Any:
        if isinstance(value, list):
            return [expand(item, stack) for item in value]
        if not isinstance(value, dict):
            return value
        reference = value.get("$ref")
        if isinstance(reference, str) and reference.startswith("#/$defs/"):
            name = reference.rsplit("/", 1)[-1]
            if name in stack or name not in definitions:
                raise RuntimeError(f"unsupported recursive or missing schema reference: {reference}")
            return expand(definitions[name], (*stack, name))
        return {key: expand(item, stack) for key, item in value.items() if key != "$defs"}

    return expand(schema)


def _is_type(value: Any, expected: str) -> bool:
    checks = {
        "object": lambda item: isinstance(item, dict),
        "array": lambda item: isinstance(item, list),
        "string": lambda item: isinstance(item, str),
        "integer": lambda item: isinstance(item, int) and not isinstance(item, bool),
        "number": lambda item: isinstance(item, (int, float)) and not isinstance(item, bool),
        "boolean": lambda item: isinstance(item, bool),
        "null": lambda item: item is None,
    }
    return checks.get(expected, lambda _item: True)(value)


def validate_value(value: Any, schema: dict[str, Any], path: str = "params") -> None:
    """Validate the JSON-Schema subset used by generated Skill contracts."""
    expected = schema.get("type")
    if expected and not _is_type(value, expected):
        raise ContractError(f"{path} must be {expected}")
    if "enum" in schema and value not in schema["enum"]:
        raise ContractError(f"{path} must be one of {schema['enum']}")
    if isinstance(value, str):
        if len(value) < int(schema.get("minLength", 0)):
            raise ContractError(f"{path} is too short")
        if "maxLength" in schema and len(value) > int(schema["maxLength"]):
            raise ContractError(f"{path} is too long")
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        if "minimum" in schema and value < schema["minimum"]:
            raise ContractError(f"{path} must be >= {schema['minimum']}")
        if "maximum" in schema and value > schema["maximum"]:
            raise ContractError(f"{path} must be <= {schema['maximum']}")
    if isinstance(value, list):
        if len(value) < int(schema.get("minItems", 0)):
            raise ContractError(f"{path} has too few items")
        if "maxItems" in schema and len(value) > int(schema["maxItems"]):
            raise ContractError(f"{path} has too many items")
        item_schema = schema.get("items", {})
        for index, item in enumerate(value):
            validate_value(item, item_schema, f"{path}[{index}]")
    if isinstance(value, dict):
        required = schema.get("required", [])
        for key in required:
            if key not in value or value[key] is None:
                raise ContractError(f"{path}.{key} is required")
        properties = schema.get("properties", {})
        for key, item in value.items():
            if key in properties:
                validate_value(item, properties[key], f"{path}.{key}")


def _redact(value: Any, key: str = "") -> Any:
    if any(marker in key.lower() for marker in ("secret", "token", "password", "api_key", "apikey")):
        return "[REDACTED]"
    if isinstance(value, dict):
        return {name: _redact(item, name) for name, item in value.items()}
    if isinstance(value, list):
        return [_redact(item, key) for item in value[:50]]
    if isinstance(value, str) and len(value) > 500:
        return value[:500] + "…"
    return value


def _log_started(execution_id: str, skill_id: str, params: dict[str, Any], task_id: int | None) -> None:
    with sqlite3.connect(WORKSPACE_DB) as connection:
        connection.execute(
            """INSERT INTO _execution_log
               (task_id, skill_id, execution_id, trigger_source, params, status, started_at)
               VALUES (?, ?, ?, 'api', ?, 'started', datetime('now'))""",
            (task_id, skill_id, execution_id, json.dumps(_redact(params), ensure_ascii=False)),
        )


def _log_finished(
    execution_id: str,
    result: Any,
    duration_ms: int,
    *,
    success: bool,
    engine: str,
    error: str | None = None,
    cli_name: str | None = None,
    cost_usd: float = 0.0,
) -> None:
    with sqlite3.connect(WORKSPACE_DB) as connection:
        connection.execute(
            """UPDATE _execution_log
               SET result=?, status=?, completed_at=datetime('now'), duration_ms=?, error=?, cli_name=?, cost_usd=?
               WHERE execution_id=?""",
            (
                json.dumps(_redact(result), ensure_ascii=False),
                "completed" if success else "failed",
                duration_ms,
                error,
                cli_name or engine,
                max(0.0, float(cost_usd or 0.0)),
                execution_id,
            ),
        )


def legacy_request(
    method: str,
    path: str,
    *,
    body: dict[str, Any] | None = None,
    query: dict[str, Any] | None = None,
    timeout_seconds: int = 30,
) -> Any:
    """Call the migration-period Fastify service with safe JSON handling."""
    url = f"{LEGACY_BASE_URL}{path}"
    if query:
        url += "?" + urllib.parse.urlencode(query, doseq=True)
    headers = {"Accept": "application/json"}
    admin_key = os.environ.get("ADMIN_API_KEY")
    if admin_key:
        headers["x-api-key"] = admin_key
    data = None
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    request = urllib.request.Request(url, data=data, headers=headers, method=method.upper())
    try:
        with urllib.request.urlopen(request, timeout=timeout_seconds) as response:
            raw = response.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        try:
            detail = json.loads(raw)
        except json.JSONDecodeError:
            detail = {"error": raw or exc.reason}
        raise RuntimeError(f"legacy HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"legacy service unavailable: {exc.reason}") from exc


def _run_cli(skill_dir: Path, contract: dict[str, Any], action: dict[str, Any], params: dict[str, Any]) -> dict[str, Any]:
    backend_dir = str(WORKSPACE_ROOT / "backend")
    if backend_dir not in sys.path:
        sys.path.insert(0, backend_dir)
    import cli as cli_module

    cli_info = cli_module.get_cli()
    if cli_info is None:
        available = cli_module.detect_cli()
        cli_info = cli_module.get_default_cli(available)
    if cli_info is None:
        raise RuntimeError("NO_CLI_AVAILABLE: install or configure Claude Code/Codex")
    prompt = cli_module.build_skill_prompt(
        skill_md=(skill_dir / "SKILL.md").read_text(encoding="utf-8"),
        contract=contract,
        params=params,
        action_name=action["name"],
        browser_skills=cli_module.get_browser_skills(),
        callable_skills=contract.get("callable_skills", []),
    )
    output_schema = action.get("output_schema") or contract.get("output_schema")
    if schema_file := action.get("output_schema_file"):
        schema_path = WORKSPACE_ROOT / str(schema_file)
        if not schema_path.exists():
            raise RuntimeError(f"output schema file not found: {schema_path}")
        output_schema = json.loads(schema_path.read_text(encoding="utf-8"))
        # Claude CLI validates the schema body but does not resolve the Draft
        # 2020-12 meta-schema URI. Preserve the source file and strip only its
        # dialect declaration for generation; native persistence validates the
        # returned report against the untouched source schema afterwards.
        output_schema.pop("$schema", None)
        if root_fields := action.get("output_schema_root_fields"):
            properties = output_schema.get("properties", {})
            output_schema["properties"] = {name: properties[name] for name in root_fields if name in properties}
            source_required = output_schema.get("required", [])
            required_extensions = action.get("output_schema_required_extensions", [])
            output_schema["required"] = [name for name in [*source_required, *required_extensions] if name in output_schema["properties"]]
        for field, limit in action.get("output_schema_array_limits", {}).items():
            property_schema = output_schema.get("properties", {}).get(field)
            if isinstance(property_schema, dict) and property_schema.get("type") == "array":
                property_schema["maxItems"] = int(limit)
        if action.get("output_schema_inline_refs"):
            output_schema = inline_local_schema_refs(output_schema)
        for field, optional_fields in action.get("output_schema_item_optional_fields", {}).items():
            root_property = output_schema.get("properties", {}).get(field)
            if not isinstance(root_property, dict):
                continue
            target = root_property.get("items") if root_property.get("type") == "array" else root_property
            if not isinstance(target, dict) or target.get("type") != "object":
                continue
            required = set(target.get("required", []))
            allowed = required | {str(name) for name in optional_fields}
            properties = target.get("properties", {})
            target["properties"] = {name: schema for name, schema in properties.items() if name in allowed}
    result = cli_module.execute_cli(
        cli=cli_info,
        prompt=prompt,
        cwd=WORKSPACE_ROOT,
        output_schema=output_schema,
        timeout_seconds=int(action.get("timeout_seconds") or contract.get("timeout_seconds", 120)),
        max_budget_usd=float(action.get("max_budget_usd") or contract.get("max_budget_usd", 5.0)),
        disable_tools=bool(action.get("disable_tools") or params.get("_preloaded_context")),
    )
    if not result.success:
        raise RuntimeError(result.error or "CLI execution failed")
    return {"result": result.data, "cli": cli_info.name, "cost_usd": result.cost_usd}


def execute_skill(
    skill_dir: Path,
    payload: dict[str, Any],
    native_handlers: dict[str, NativeHandler],
) -> dict[str, Any]:
    """Validate, route, audit and return one Skill invocation."""
    if not isinstance(payload, dict):
        return {"success": False, "error": "request must be an object", "code": "VALIDATION_ERROR"}
    contract = json.loads((skill_dir / "contract.json").read_text(encoding="utf-8"))
    action_name = payload.get("action") or contract.get("default_action")
    params = payload.get("params")
    if params is None:
        params = {key: value for key, value in payload.items() if key not in {"action", "task_id"}}
    if not isinstance(params, dict):
        return {"success": False, "error": "params must be an object", "code": "VALIDATION_ERROR"}
    action = next((item for item in contract.get("actions", []) if item.get("name") == action_name), None)
    if action is None:
        return {"success": False, "error": f"unknown action: {action_name}", "code": "UNKNOWN_ACTION"}
    try:
        validate_value(params, action.get("input_schema", {"type": "object"}))
    except ContractError as exc:
        return {"success": False, "error": str(exc), "code": "VALIDATION_ERROR"}

    execution_id = f"exec_{uuid.uuid4().hex[:16]}"
    task_id = payload.get("task_id")
    started = time.perf_counter()
    _log_started(execution_id, contract["skill_id"], params, task_id if isinstance(task_id, int) else None)
    engine = action.get("execution_engine", "cli")
    try:
        if engine in {"native", "sqlite3"}:
            handler = native_handlers.get(action_name)
            if handler is None:
                raise RuntimeError(f"no {engine} handler registered for {action_name}")
            data = handler(dict(params))
        elif engine == "cli":
            prepared_params = dict(params)
            if prepare := native_handlers.get(f"prepare:{action_name}"):
                prepared_params = prepare(prepared_params)
            data = _run_cli(skill_dir, contract, action, prepared_params)
        else:
            raise RuntimeError(f"unsupported execution engine: {engine}")
        duration_ms = max(0, int((time.perf_counter() - started) * 1000))
        response = {
            "success": True,
            "data": data,
            "execution_id": execution_id,
            "duration_ms": duration_ms,
            "engine": engine,
        }
        cli_name = data.get("cli") if engine == "cli" and isinstance(data, dict) else None
        cost_usd = data.get("cost_usd", 0.0) if engine == "cli" and isinstance(data, dict) else 0.0
        _log_finished(
            execution_id,
            data,
            duration_ms,
            success=True,
            engine=engine,
            cli_name=cli_name,
            cost_usd=float(cost_usd or 0.0),
        )
        return response
    except Exception as exc:  # return stable contract instead of leaking traceback
        duration_ms = max(0, int((time.perf_counter() - started) * 1000))
        _log_finished(execution_id, {}, duration_ms, success=False, engine=engine, error=str(exc))
        return {
            "success": False,
            "error": str(exc),
            "code": "EXECUTION_ERROR",
            "execution_id": execution_id,
            "duration_ms": duration_ms,
            "engine": engine,
        }
