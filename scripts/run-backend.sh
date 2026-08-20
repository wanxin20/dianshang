#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/../backend"
exec python -m uvicorn server:app --host 127.0.0.1 --port 8000
