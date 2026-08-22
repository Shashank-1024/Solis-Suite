@echo off
setlocal enabledelayedexpansion

set "SCRIPT_DIR=%~dp0"
set "VENV_DIR=%SCRIPT_DIR%venv"
set "PYTHON_EXE=%VENV_DIR%\Scripts\python.exe"
set "SERVER_PY=%SCRIPT_DIR%server.py"

echo.
echo =====================================================================
echo  Optima v0.10.0 - Installer
echo =====================================================================
echo.

REM ---- Check Python availability ----------------------------------------
python --version >nul 2>&1
if errorlevel 1 (
    echo [ERROR] Python not found in PATH.
    echo         Install Python 3.10+ from https://python.org and re-run.
    exit /b 1
)

for /f "tokens=2" %%v in ('python --version 2^>^&1') do set PY_VER=%%v
echo [OK] Python %PY_VER% found.

REM ---- Create virtual environment ---------------------------------------
echo.
echo Creating virtual environment at:
echo   %VENV_DIR%
echo.
python -m venv "%VENV_DIR%"
if errorlevel 1 (
    echo [ERROR] Failed to create virtual environment.
    exit /b 1
)
echo [OK] Virtual environment created.

REM ---- Install dependencies ---------------------------------------------
echo.
echo Installing dependencies (fastmcp, pyyaml, watchdog)...
"%VENV_DIR%\Scripts\pip.exe" install --upgrade pip --quiet
if errorlevel 1 (
    echo [ERROR] pip upgrade failed.
    exit /b 1
)
"%VENV_DIR%\Scripts\pip.exe" install -r "%SCRIPT_DIR%requirements.txt" --quiet
if errorlevel 1 (
    echo [ERROR] Failed to install dependencies from requirements.txt.
    exit /b 1
)
echo [OK] Dependencies installed (including watchdog for file watching).

REM ---- Write install location marker ------------------------------------
set "OPTIMA_ROOT=%~dp0"
if "%OPTIMA_ROOT:~-1%"=="\" set "OPTIMA_ROOT=%OPTIMA_ROOT:~0,-1%"
if not exist "%USERPROFILE%\.optima" mkdir "%USERPROFILE%\.optima"
echo %OPTIMA_ROOT%> "%USERPROFILE%\.optima\install_location.txt"
echo [OK] Install location recorded for VS Code extension auto-detection.

REM ---- Auto-register with Claude Code -----------------------------------
echo.
echo Registering Optima with Claude Code...
claude mcp add optima "%PYTHON_EXE%" -- "%SERVER_PY%" 2>nul
if %ERRORLEVEL% EQU 0 (
    echo [OK] Optima registered with Claude Code. Restart Claude Code for it to take effect.
) else (
    echo [!] Could not auto-register with Claude Code ^(it may not be installed or on PATH^).
    echo     You can register manually by running:
    echo       claude mcp add optima "%PYTHON_EXE%" -- "%SERVER_PY%"
)
echo.

REM ---- Build JSON-safe paths (replace \ with \\) ------------------------
set "PYTHON_JSON=%PYTHON_EXE:\=\\%"
set "SERVER_JSON=%SERVER_PY:\=\\%"

REM ---- Print MCP config block -------------------------------------------
echo.
echo =====================================================================
echo  STEP 1 — ADD THIS TO CLAUDE CODE MCP SETTINGS
echo.
echo  Open Claude Code Settings (Ctrl+,) then go to:
echo    Developer ^> Edit Config  (or open claude_desktop_config.json)
echo.
echo  Paste this inside the "mcpServers" object:
echo =====================================================================
echo.
echo   "trackpilot": {
echo     "command": "%PYTHON_JSON%",
echo     "args": ["%SERVER_JSON%"],
echo     "transport": "stdio"
echo   }
echo.
echo =====================================================================
echo  STEP 2 — RESTART CLAUDE CODE
echo  The TrackPilot tools will appear after restart.
echo =====================================================================
echo.
echo =====================================================================
echo  AVAILABLE TOOLS (v0.2.0) — 12 total
echo =====================================================================
echo.
echo  --- Spec Reading (v0.1) ---
echo  get_spec(project_path)              Load and display the full spec
echo  get_section(project_path, section)  Get one section (goals, tech_stack, etc.)
echo  list_projects()                     Scan for projects with spec files
echo  validate_spec(project_path)         Check spec coverage percentage
echo  find_spec_sources(project_path)     List all spec files found
echo.
echo  --- Project Registry (v0.2) ---
echo  register_project(name, path)        Register a project by name
echo  list_registered_projects()          Show all registered projects
echo.
echo  --- Write-back (v0.2) ---
echo  update_section(project, section,    Write content into trackpilot.yaml
echo    content, mode)
echo  add_decision(project, decision,     Log an architecture decision
echo    reason, made_by)
echo.
echo  --- Git + Diagnostics (v0.2) ---
echo  get_diff_summary(project, commits)  Summarise recent git commits
echo  health_check()                      Full server diagnostic report
echo.
echo =====================================================================
echo  STEP 3 — REGISTER YOUR FIRST PROJECT
echo =====================================================================
echo.
echo  In Claude Code, run:
echo    register_project('MyProject', 'C:\path\to\myproject')
echo.
echo  Then use the name everywhere:
echo    get_spec('MyProject')
echo    validate_spec('MyProject')
echo    add_decision('MyProject', 'Use PostgreSQL', 'Existing infra', 'Shashank')
echo.
echo =====================================================================
echo  STEP 4 — CREATE A SPEC (OPTIONAL)
echo =====================================================================
echo.
echo  Copy example\trackpilot.yaml into your project folder and fill it in.
echo  Or just add ## Goals, ## Tech Stack sections to your README.md or
echo  CLAUDE.md — TrackPilot finds and parses them automatically.
echo.
echo =====================================================================
echo  Installation complete!  TrackPilot v0.2.0 is ready.
echo =====================================================================
echo.

endlocal
