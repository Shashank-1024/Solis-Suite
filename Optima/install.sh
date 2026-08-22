#!/usr/bin/env bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/venv"
PYTHON_EXE="$VENV_DIR/bin/python"
SERVER_PY="$SCRIPT_DIR/server.py"

echo ""
echo "====================================================================="
echo " Optima v0.10.0 - Installer"
echo "====================================================================="
echo ""

# ---- Check Python availability ----------------------------------------
if ! command -v python3 &>/dev/null; then
    echo "[ERROR] python3 not found in PATH."
    echo "        Install Python 3.10+ and re-run."
    exit 1
fi

PY_VER=$(python3 --version 2>&1 | awk '{print $2}')
echo "[OK] Python $PY_VER found."

# ---- Create virtual environment ---------------------------------------
echo ""
echo "Creating virtual environment at:"
echo "  $VENV_DIR"
echo ""
python3 -m venv "$VENV_DIR"
echo "[OK] Virtual environment created."

# ---- Install dependencies ---------------------------------------------
echo ""
echo "Installing dependencies..."
"$VENV_DIR/bin/pip" install --upgrade pip --quiet
"$VENV_DIR/bin/pip" install -r "$SCRIPT_DIR/requirements.txt" --quiet
echo "[OK] Dependencies installed."

# ---- Write install location marker ------------------------------------
mkdir -p ~/.optima
echo "$SCRIPT_DIR" > ~/.optima/install_location.txt
echo "[OK] Install location recorded for VS Code extension auto-detection."

# ---- Auto-register with Claude Code -----------------------------------
echo ""
echo "Registering Optima with Claude Code..."
if claude mcp add optima "$PYTHON_EXE" -- "$SERVER_PY" 2>/dev/null; then
    echo "[OK] Optima registered with Claude Code. Restart Claude Code for it to take effect."
else
    echo "[!] Could not auto-register with Claude Code (it may not be installed or on PATH)."
    echo "    You can register manually by running:"
    echo "      claude mcp add optima \"$PYTHON_EXE\" -- \"$SERVER_PY\""
fi
echo ""

# ---- Print MCP config block -------------------------------------------
echo ""
echo "====================================================================="
echo " STEP 1 — ADD THIS TO CLAUDE CODE MCP SETTINGS"
echo ""
echo " Open Claude Code Settings then go to:"
echo "   Developer > Edit Config  (or open claude_desktop_config.json)"
echo ""
echo " Paste this inside the \"mcpServers\" object:"
echo "====================================================================="
echo ""
echo "  \"optima\": {"
echo "    \"command\": \"$PYTHON_EXE\","
echo "    \"args\": [\"$SERVER_PY\"],"
echo "    \"transport\": \"stdio\""
echo "  }"
echo ""
echo "====================================================================="
echo " STEP 2 — RESTART CLAUDE CODE"
echo " The Optima tools will appear after restart."
echo "====================================================================="
echo ""
echo "====================================================================="
echo " STEP 3 — REGISTER YOUR FIRST PROJECT"
echo "====================================================================="
echo ""
echo " In Claude Code, run:"
echo "   optima: register MyProject /path/to/myproject"
echo ""
echo "====================================================================="
echo " STEP 4 — OPTIONAL: ENABLE AI DRIFT DETECTION"
echo "====================================================================="
echo ""
echo " Get a free Groq API key at https://console.groq.com"
echo " Then add it to $SCRIPT_DIR/.env:"
echo "   GROQ_API_KEY=gsk_..."
echo ""
echo "====================================================================="
echo " Installation complete!  Optima v0.10.0 is ready."
echo "====================================================================="
echo ""
