#!/usr/bin/env python3
"""
CLI Detection Script — Phase 0 initialization step.
Detects available AI CLI tools (Claude Code, CodeX) and writes config.

Usage:
  python3 scripts/check-cli.py [--workspace <path>]

Output:
  Updates workspace.json with "cli" section:
  {
    "cli": {
      "available": ["claude", "codex"],
      "default": "claude",
      "detected_at": "2026-07-26T...",
      "claude": {"path": "...", "version": "2.1.168", "available": true},
      "codex": {"path": "...", "version": "...", "available": true}
    }
  }

Also updates docs/STATE.json with cli detection status.
"""

import json
import os
import shutil
import subprocess
import sys
from datetime import datetime
from pathlib import Path


def find_claude():
    """Find Claude Code CLI binary. Checks multiple known locations."""
    # 1. Direct PATH
    path = shutil.which("claude")
    if path:
        return _get_version("claude", path)

    # 2. VSCode extension bundled
    vscode_ext = Path.home() / ".vscode" / "extensions"
    if vscode_ext.exists():
        for d in sorted(vscode_ext.glob("anthropic.claude-code-*"), reverse=True):
            binary = d / "resources" / "native-binary" / "claude"
            if binary.exists():
                return _get_version("claude", str(binary))

    # 3. npm global
    npm = Path.home() / ".npm" / "global" / "bin" / "claude"
    if npm.exists():
        return {"name": "claude", "path": str(npm), "version": "unknown", "available": True}

    # 4. bun cache
    bun = Path.home() / ".bun" / "install" / "cache"
    if bun.exists():
        for d in bun.glob("@anthropic-ai/claude-code@*"):
            binary = d / "claude"
            if binary.exists():
                return {"name": "claude", "path": str(binary), "version": "unknown", "available": True}

    return {"name": "claude", "path": None, "version": None, "available": False}


def find_codex():
    """Find CodeX CLI binary."""
    path = shutil.which("codex")
    if path:
        return _get_version("codex", path)
    return {"name": "codex", "path": None, "version": None, "available": False}


def _get_version(name, path):
    """Try to get CLI version string."""
    try:
        result = subprocess.run(
            [path, "--version"], capture_output=True, text=True, timeout=10
        )
        version = result.stdout.strip().split()[-1] if result.returncode == 0 else "unknown"
        return {"name": name, "path": path, "version": version, "available": True}
    except Exception:
        return {"name": name, "path": path, "version": "unknown", "available": True}


def check_cli_health(cli_info):
    """Quick smoke test — can the CLI execute a trivial prompt?"""
    if not cli_info.get("available") or not cli_info.get("path"):
        return False, None

    try:
        if cli_info["name"] == "claude":
            result = subprocess.run(
                [cli_info["path"], "-p", "--output-format", "json",
                 "--permission-mode", "bypassPermissions",
                 "--no-session-persistence",
                 "Reply with exactly: {\"ok\":true}"],
                capture_output=True, text=True, timeout=30,
            )
        elif cli_info["name"] == "codex":
            result = subprocess.run(
                [cli_info["path"], "exec", "--json", "--full-auto",
                 "Reply with exactly: {\"ok\":true}"],
                capture_output=True, text=True, timeout=30,
            )
        else:
            return False, "Unknown CLI"

        if result.returncode == 0:
            return True, "OK"
        else:
            return False, result.stderr.strip()[:200]
    except subprocess.TimeoutExpired:
        return False, "Health check timed out (30s)"
    except Exception as e:
        return False, str(e)[:200]


def main(workspace_path=None):
    if workspace_path is None:
        workspace_path = Path.cwd()
    else:
        workspace_path = Path(workspace_path)

    print(f"🔍 Detecting AI CLI tools in: {workspace_path}")

    # Detect CLIs
    claude_info = find_claude()
    codex_info = find_codex()

    available = []
    if claude_info["available"]:
        available.append("claude")
        print(f"  ✅ Claude Code: {claude_info['path']} (v{claude_info['version']})")
    else:
        print(f"  ❌ Claude Code: not found")

    if codex_info["available"]:
        available.append("codex")
        print(f"  ✅ CodeX: {codex_info['path']} (v{codex_info['version']})")
    else:
        print(f"  ❌ CodeX: not found")

    # Health checks
    print("\n🏥 Running health checks...")
    for info in [claude_info, codex_info]:
        if info["available"]:
            ok, msg = check_cli_health(info)
            info["healthy"] = ok
            info["health_msg"] = msg
            status = "✅" if ok else "❌"
            print(f"  {status} {info['name']}: {msg}")
        else:
            info["healthy"] = False
            info["health_msg"] = "CLI not available"

    default = available[0] if available else None

    # Build CLI config
    cli_config = {
        "available": available,
        "default": default,
        "detected_at": datetime.now().isoformat(),
        "claude": {k: claude_info[k] for k in ["name", "path", "version", "available", "healthy", "health_msg"]},
        "codex": {k: codex_info[k] for k in ["name", "path", "version", "available", "healthy", "health_msg"]},
    }

    # Update workspace.json
    ws_path = workspace_path / "workspace.json"
    if ws_path.exists():
        with open(ws_path) as f:
            ws = json.load(f)
        ws["cli"] = cli_config
        with open(ws_path, "w") as f:
            json.dump(ws, f, indent=2, ensure_ascii=False)
        print(f"\n📝 Updated {ws_path}")

    # Update STATE.json
    state_path = workspace_path / "docs" / "STATE.json"
    if state_path.exists():
        with open(state_path) as f:
            state = json.load(f)
        state["cli"] = cli_config
        # Also mark that CLI was detected
        if "phases" in state and "init" in state["phases"]:
            if "cli_detection" not in state["phases"]["init"]["artifacts"]:
                state["phases"]["init"]["artifacts"].append("cli_detection")
        with open(state_path, "w") as f:
            json.dump(state, f, indent=2, ensure_ascii=False)
        print(f"📝 Updated {state_path}")

    # Summary
    print(f"\n📊 CLI Detection Summary:")
    print(f"   Available: {available if available else 'NONE'}")
    print(f"   Default:   {default or 'NONE'}")
    print(f"   ⚠️  At least one AI CLI is required for programmatic Skill execution.")
    if not available:
        print(f"   Install:   Claude Code → https://docs.anthropic.com/en/docs/claude-code/overview")
        print(f"              CodeX      → npm install -g @openai/codex-cli")

    return cli_config


if __name__ == "__main__":
    workspace = sys.argv[2] if len(sys.argv) > 2 and sys.argv[1] == "--workspace" else None
    main(workspace)
