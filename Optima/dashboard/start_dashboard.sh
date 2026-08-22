#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OPTIMA_DIR="$(dirname "$SCRIPT_DIR")"

echo "====================================================="
echo " Optima Dashboard v0.10.0"
echo "====================================================="
echo ""
echo "Starting dashboard at http://localhost:7842"
echo "Press Ctrl+C to stop."
echo ""

cd "$OPTIMA_DIR"
"$OPTIMA_DIR/venv/bin/python" "$SCRIPT_DIR/dashboard.py"
