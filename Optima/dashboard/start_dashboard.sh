#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPTIMA_DIR="$(dirname "$SCRIPT_DIR")"

OPTIMA_VER="$("$OPTIMA_DIR/venv/bin/python" -c "import sys; sys.path.insert(0, sys.argv[1]); from version import VERSION; print(VERSION)" "$OPTIMA_DIR" 2>/dev/null || echo "?")"

echo "====================================================="
echo " Optima Dashboard v$OPTIMA_VER"
echo "====================================================="
echo ""
echo "Starting dashboard at http://localhost:7842"
echo "Press Ctrl+C to stop."
echo ""

cd "$OPTIMA_DIR"
"$OPTIMA_DIR/venv/bin/python" "$SCRIPT_DIR/dashboard.py"
