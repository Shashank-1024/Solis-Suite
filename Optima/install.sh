#!/usr/bin/env bash
# Optima installer for macOS / Linux.
#   ./install.sh              install (asks before rebuilding a venv made with another Python)
#   ./install.sh --dry-run    print every step, change nothing
#   ./install.sh --rebuild    rebuild an existing venv without asking
set -euo pipefail

DRY_RUN=0
FORCE_REBUILD=0
for arg in "$@"; do
    case "$arg" in
        --dry-run) DRY_RUN=1 ;;
        --rebuild) FORCE_REBUILD=1 ;;
        *) echo "[ERROR] Unknown option: $arg"; echo "        Usage: ./install.sh [--dry-run] [--rebuild]"; exit 2 ;;
    esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
VENV_DIR="$SCRIPT_DIR/venv"
VENV_PY="$VENV_DIR/bin/python"
SERVER_PY="$SCRIPT_DIR/server.py"
MARKER_DIR="$HOME/.optima"
MARKER_FILE="$MARKER_DIR/install_location.txt"
MCP_ADD_CMD="claude mcp add optima \"$VENV_PY\" -- \"$SERVER_PY\""

# run "description" cmd args...   (prints only, in dry-run mode)
run() {
    local desc="$1"; shift
    if [ "$DRY_RUN" = 1 ]; then
        echo "[dry-run] $desc:"
        printf '            '; printf '%q ' "$@"; echo
    else
        echo "$desc..."
        "$@"
    fi
}

echo ""
echo "====================================================================="
echo " Optima v0.12.2 - Installer"
[ "$DRY_RUN" = 1 ] && echo " DRY RUN: nothing will be changed"
echo "====================================================================="
echo ""

# ---- 1. Find Python 3.12 (3.13 and 3.11 also accepted) ----------------------
py_minor() { "$1" -c 'import sys; print("%d.%d" % sys.version_info[:2])' 2>/dev/null || true; }
PY_EXE=""
PY_VER=""
for cand in python3.12 python3.13 python3.11 python3; do
    if command -v "$cand" >/dev/null 2>&1; then
        v="$(py_minor "$cand")"
        case "$v" in
            3.11|3.12|3.13) PY_EXE="$(command -v "$cand")"; PY_VER="$v"; break ;;
        esac
    fi
done
if [ -z "$PY_EXE" ]; then
    echo "[ERROR] Python 3.12 was not found (3.13 and 3.11 are also accepted)."
    echo ""
    echo "        macOS:          brew install python@3.12   (or https://www.python.org/downloads/)"
    echo "        Debian/Ubuntu:  sudo apt install python3.12 python3.12-venv"
    echo ""
    echo "        Then run ./install.sh again. Nothing was changed; no venv was created."
    exit 1
fi
echo "[OK] Python $PY_VER found: $PY_EXE"
[ "$PY_VER" != "3.12" ] && echo "     Python 3.12 is recommended; $PY_VER is supported."

# ---- 2. Virtual environment ---------------------------------------------------
echo ""
VENV_ACTION=create
if [ -f "$VENV_DIR/pyvenv.cfg" ]; then
    VENV_VER="$(sed -n 's/^version\(_info\)\{0,1\} *= *//p' "$VENV_DIR/pyvenv.cfg" | head -n1)"
    VENV_MM="$(echo "${VENV_VER:-unknown}" | cut -d. -f1,2)"
    if [ ! -x "$VENV_PY" ]; then
        echo "[!] A venv exists at $VENV_DIR but has no bin/python; it will be rebuilt."
        VENV_ACTION=rebuild
    elif [ "$VENV_MM" = "$PY_VER" ]; then
        VENV_ACTION=reuse
    else
        echo "[!] The existing venv was built with Python ${VENV_VER:-unknown}, but this install uses Python $PY_VER."
        echo "    A venv built on another Python version can fail with import errors, so it should be rebuilt."
        if [ "$FORCE_REBUILD" = 1 ]; then
            echo "    --rebuild given: rebuilding it."
            VENV_ACTION=rebuild
        elif [ "$DRY_RUN" = 1 ]; then
            echo "[dry-run] Would ask whether to rebuild it (or rebuild without asking with --rebuild)."
            VENV_ACTION=rebuild
        else
            read -r -p "    Rebuild the venv with Python $PY_VER now? [Y/n] " answer || answer=""
            case "$answer" in
                [nN]|[nN][oO])
                    echo "[ERROR] Not rebuilding. Optima will not run reliably in the old venv. Re-run ./install.sh"
                    echo "        to rebuild, or delete $VENV_DIR yourself first."
                    exit 1 ;;
                *) VENV_ACTION=rebuild ;;
            esac
        fi
    fi
fi
if [ "$VENV_ACTION" = reuse ]; then
    echo "[OK] Reusing existing virtual environment (Python $PY_VER): $VENV_DIR"
else
    [ "$VENV_ACTION" = rebuild ] && run "Remove the old virtual environment" rm -rf "$VENV_DIR"
    run "Create virtual environment at $VENV_DIR" "$PY_EXE" -m venv "$VENV_DIR"
fi

# ---- 3. Dependencies (server + dashboard) -------------------------------------
echo ""
run "Upgrade pip in the venv" "$VENV_PY" -m pip install --upgrade pip --quiet
run "Install requirements.txt" "$VENV_PY" -m pip install -r "$SCRIPT_DIR/requirements.txt" --quiet
run "Install dashboard/requirements.txt" "$VENV_PY" -m pip install -r "$SCRIPT_DIR/dashboard/requirements.txt" --quiet
[ "$DRY_RUN" = 1 ] || echo "[OK] Dependencies installed."

# ---- 4. Install location marker (used by the VS Code extension) ---------------
echo ""
if [ "$DRY_RUN" = 1 ]; then
    echo "[dry-run] Would write \"$SCRIPT_DIR\" to $MARKER_FILE"
else
    mkdir -p "$MARKER_DIR"
    printf '%s\n' "$SCRIPT_DIR" > "$MARKER_FILE"
    echo "[OK] Install location written to $MARKER_FILE"
fi

# ---- 5. VS Code extension (optional; never fails the install) -------------------
# A download ships exactly one optima-vscode-*.vsix; with several, the last listed is used.
echo ""
VSCODE_STATUS="skipped"
VSIX=""
for f in "$SCRIPT_DIR"/vscode-extension/optima-vscode-*.vsix; do
    [ -f "$f" ] && VSIX="$f"
done
if [ -z "$VSIX" ]; then
    echo "[i] No optima-vscode-*.vsix in vscode-extension/; skipping the VS Code extension."
elif ! command -v code >/dev/null 2>&1; then
    echo "[i] VS Code's \`code\` command not found. To add the Optima extension later, run:"
    echo "      code --install-extension \"$VSIX\""
    echo "    or in VS Code: Extensions view, \"...\" menu, \"Install from VSIX...\", and pick that file."
    VSCODE_STATUS="not installed (manual step above)"
elif [ "$DRY_RUN" = 1 ]; then
    echo "[dry-run] Would run: code --install-extension \"$VSIX\" --force"
    VSCODE_STATUS="would install"
else
    echo "Installing the Optima VS Code extension..."
    if code --install-extension "$VSIX" --force; then
        echo "[OK] Optima VS Code extension installed. Reload VS Code to use it."
        VSCODE_STATUS="installed"
    else
        echo "[!] \"code --install-extension\" did not succeed. Optima still works; to retry:"
        echo "      code --install-extension \"$VSIX\""
        VSCODE_STATUS="not installed (see above)"
    fi
fi

# ---- 6. Claude Code (optional) -------------------------------------------------
echo ""
CLAUDE_STATUS="skipped"
if ! command -v claude >/dev/null 2>&1; then
    echo "[i] Claude Code not found; Optima works without it via the VS Code extension and \`cli.py\`."
    echo "    To connect it later, run:"
    echo "      $MCP_ADD_CMD"
elif [ "$DRY_RUN" = 1 ]; then
    echo "[dry-run] Would run: $MCP_ADD_CMD"
    CLAUDE_STATUS="would register"
else
    echo "Registering Optima with Claude Code..."
    if claude mcp add optima "$VENV_PY" -- "$SERVER_PY"; then
        echo "[OK] Optima registered with Claude Code. Restart Claude Code to load it."
        CLAUDE_STATUS="registered"
    else
        echo "[!] \"claude mcp add\" did not succeed (Optima may already be registered). Optima still works"
        echo "    without it. To check or retry:  claude mcp list"
        echo "                                   $MCP_ADD_CMD"
        CLAUDE_STATUS="not registered (see above)"
    fi
fi

# ---- 7. Summary ------------------------------------------------------------------
echo ""
echo "====================================================================="
if [ "$DRY_RUN" = 1 ]; then echo " Dry run complete. Nothing was changed."; else echo " Optima is installed."; fi
echo "====================================================================="
echo " Python:       $PY_VER ($PY_EXE)"
echo " Venv:         $VENV_DIR"
echo " Packages:     requirements.txt + dashboard/requirements.txt"
echo " Marker:       $MARKER_FILE"
echo " VS Code ext:  $VSCODE_STATUS"
echo " Claude Code:  $CLAUDE_STATUS"
echo ""
echo " Without an agent:"
echo "   VS Code: with the Optima extension, open a project, run \"Optima: Register This Workspace\"."
echo "   Terminal, from $SCRIPT_DIR:"
echo "     venv/bin/python cli.py health"
echo "     venv/bin/python cli.py \"register MyProject /path/to/project\""
echo "     venv/bin/python cli.py --list"
echo ""
echo " With Claude Code: restart it, then ask \"optima: health\"."
echo ""
echo " Optional AI drift detection: add GROQ_API_KEY=... to $SCRIPT_DIR/.env"
echo " (free key at https://console.groq.com)."
echo "====================================================================="
