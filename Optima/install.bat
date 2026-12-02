@echo off
REM Optima installer for Windows.
REM   install.bat              install (asks before rebuilding a venv made with another Python)
REM   install.bat --dry-run    print every step, change nothing
REM   install.bat --rebuild    rebuild an existing venv without asking
setlocal EnableExtensions DisableDelayedExpansion

REM Read the script folder before argument parsing: "shift" also shifts %0.
set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"

set "DRY_RUN=0"
set "FORCE_REBUILD=0"
:parse_args
if "%~1"=="" goto args_done
if /i "%~1"=="--dry-run" (set "DRY_RUN=1") else if /i "%~1"=="--rebuild" (set "FORCE_REBUILD=1") else (
    echo [ERROR] Unknown option: %~1
    echo         Usage: install.bat [--dry-run] [--rebuild]
    exit /b 2
)
shift
goto parse_args
:args_done

set "VENV_DIR=%SCRIPT_DIR%\venv"
set "VENV_PY=%VENV_DIR%\Scripts\python.exe"
set "SERVER_PY=%SCRIPT_DIR%\server.py"
set "MARKER_DIR=%USERPROFILE%\.optima"
set "MARKER_FILE=%MARKER_DIR%\install_location.txt"
set "MCP_ADD_CMD=claude mcp add optima "%VENV_PY%" -- "%SERVER_PY%""

echo.
echo =====================================================================
echo  Optima v0.12.2 - Installer
if "%DRY_RUN%"=="1" echo  DRY RUN: nothing will be changed
echo =====================================================================
echo.

REM ---- 1. Find Python 3.12 (3.13 and 3.11 also accepted) --------------------
set "PY_EXE="
set "PY_VER="
for %%V in (3.12 3.13 3.11) do (
    if not defined PY_EXE call :try_py_launcher %%V
)
if not defined PY_EXE call :try_python_on_path
if not defined PY_EXE goto no_python
echo [OK] Python %PY_VER% found: %PY_EXE%
if not "%PY_VER%"=="3.12" echo      Python 3.12 is recommended; %PY_VER% is supported.

REM ---- 2. Virtual environment -----------------------------------------------
echo.
set "VENV_ACTION=create"
if exist "%VENV_DIR%\pyvenv.cfg" call :check_existing_venv
if "%VENV_ACTION%"=="abort" exit /b 1
if "%VENV_ACTION%"=="reuse" (
    echo [OK] Reusing existing virtual environment ^(Python %PY_VER%^): %VENV_DIR%
    goto venv_done
)
if "%VENV_ACTION%"=="rebuild" (
    call :run "Remove the old virtual environment" rmdir /s /q "%VENV_DIR%"
    if errorlevel 1 exit /b 1
)
call :run "Create virtual environment at %VENV_DIR%" "%PY_EXE%" -m venv "%VENV_DIR%"
if errorlevel 1 (
    echo [ERROR] Failed to create the virtual environment.
    exit /b 1
)
:venv_done

REM ---- 3. Dependencies (server + dashboard) ---------------------------------
echo.
call :run "Upgrade pip in the venv" "%VENV_PY%" -m pip install --upgrade pip --quiet
if errorlevel 1 (
    echo [ERROR] pip upgrade failed.
    exit /b 1
)
call :run "Install requirements.txt" "%VENV_PY%" -m pip install -r "%SCRIPT_DIR%\requirements.txt" --quiet
if errorlevel 1 (
    echo [ERROR] Failed to install requirements.txt.
    exit /b 1
)
call :run "Install dashboard\requirements.txt" "%VENV_PY%" -m pip install -r "%SCRIPT_DIR%\dashboard\requirements.txt" --quiet
if errorlevel 1 (
    echo [ERROR] Failed to install dashboard\requirements.txt.
    exit /b 1
)
if "%DRY_RUN%"=="0" echo [OK] Dependencies installed.

REM ---- 4. Install location marker (used by the VS Code extension) -----------
echo.
if "%DRY_RUN%"=="1" (
    echo [dry-run] Would write "%SCRIPT_DIR%" to %MARKER_FILE%
) else (
    if not exist "%MARKER_DIR%" mkdir "%MARKER_DIR%"
    > "%MARKER_FILE%" echo %SCRIPT_DIR%
    echo [OK] Install location written to %MARKER_FILE%
)

REM ---- 5. VS Code extension (optional; never fails the install) ---------------
REM A download ships exactly one optima-vscode-*.vsix; with several, the last listed is used.
echo.
set "VSCODE_STATUS=skipped"
set "VSIX="
for %%F in ("%SCRIPT_DIR%\vscode-extension\optima-vscode-*.vsix") do set "VSIX=%%~fF"
if not defined VSIX goto vscode_no_vsix
where code >nul 2>&1
if errorlevel 1 goto vscode_missing
if "%DRY_RUN%"=="1" goto vscode_dry
echo Installing the Optima VS Code extension...
call code --install-extension "%VSIX%" --force
if errorlevel 1 goto vscode_failed
echo [OK] Optima VS Code extension installed. Reload VS Code to use it.
set "VSCODE_STATUS=installed"
goto vscode_done
:vscode_failed
echo [!] "code --install-extension" did not succeed. Optima still works; to retry:
echo       code --install-extension "%VSIX%"
set "VSCODE_STATUS=not installed (see above)"
goto vscode_done
:vscode_dry
echo [dry-run] Would run: code --install-extension "%VSIX%" --force
set "VSCODE_STATUS=would install"
goto vscode_done
:vscode_missing
echo [i] VS Code's `code` command not found. To add the Optima extension later, run:
echo       code --install-extension "%VSIX%"
echo     or in VS Code: Extensions view, "..." menu, "Install from VSIX...", and pick that file.
set "VSCODE_STATUS=not installed (manual step above)"
goto vscode_done
:vscode_no_vsix
echo [i] No optima-vscode-*.vsix in vscode-extension\; skipping the VS Code extension.
:vscode_done
REM Clear errorlevel so a failed optional step cannot leak into later checks.
ver >nul

REM ---- 6. Claude Code (optional) --------------------------------------------
echo.
set "CLAUDE_STATUS=skipped"
where claude >nul 2>&1
if errorlevel 1 goto claude_missing
if "%DRY_RUN%"=="1" (
    echo [dry-run] Would run: %MCP_ADD_CMD%
    set "CLAUDE_STATUS=would register"
    goto claude_done
)
echo Registering Optima with Claude Code...
call %MCP_ADD_CMD%
if errorlevel 1 (
    echo [!] "claude mcp add" did not succeed ^(Optima may already be registered^). Optima still works
    echo     without it. To check or retry:  claude mcp list
    echo                                    %MCP_ADD_CMD%
    set "CLAUDE_STATUS=not registered (see above)"
) else (
    echo [OK] Optima registered with Claude Code. Restart Claude Code to load it.
    set "CLAUDE_STATUS=registered"
)
goto claude_done
:claude_missing
echo [i] Claude Code not found; Optima works without it via the VS Code extension and `cli.py`.
echo     To connect it later, run:
echo       %MCP_ADD_CMD%
:claude_done

REM ---- 7. Summary -------------------------------------------------------------
echo.
echo =====================================================================
if "%DRY_RUN%"=="1" (echo  Dry run complete. Nothing was changed.) else (echo  Optima is installed.)
echo =====================================================================
echo  Python:       %PY_VER% ^(%PY_EXE%^)
echo  Venv:         %VENV_DIR%
echo  Packages:     requirements.txt + dashboard\requirements.txt
echo  Marker:       %MARKER_FILE%
echo  VS Code ext:  %VSCODE_STATUS%
echo  Claude Code:  %CLAUDE_STATUS%
echo.
echo  Without an agent:
echo    VS Code: with the Optima extension, open a project, run "Optima: Register This Workspace".
echo    Terminal, from %SCRIPT_DIR%:
echo      venv\Scripts\python.exe cli.py health
echo      venv\Scripts\python.exe cli.py "register MyProject C:\path\to\project"
echo      venv\Scripts\python.exe cli.py --list
echo.
echo  With Claude Code: restart it, then ask "optima: health".
echo.
echo  Optional AI drift detection: add GROQ_API_KEY=... to %SCRIPT_DIR%\.env
echo  ^(free key at https://console.groq.com^).
echo =====================================================================
endlocal
exit /b 0

REM ===========================================================================
REM Subroutines
REM ===========================================================================

:try_py_launcher
REM %1 = version such as 3.12. Sets PY_EXE / PY_VER if the py launcher has it.
where py >nul 2>&1 || exit /b 0
REM Only ask py for versions it lists, so a missing version is never auto-installed.
py -0p 2>nul | findstr /r /c:"[-:]%1[^0-9]" >nul || exit /b 0
set "CAND="
for /f "usebackq delims=" %%P in (`py -%1 -c "import sys; print(sys.executable)" 2^>nul`) do set "CAND=%%P"
if not defined CAND exit /b 0
set "PY_EXE=%CAND%"
set "PY_VER=%1"
exit /b 0

:try_python_on_path
REM Fallback when the py launcher is missing: "python" on PATH, if it is 3.11-3.13.
where python >nul 2>&1 || exit /b 0
set "CAND_VER="
for /f "usebackq delims=" %%P in (`python -c "import sys; print('%%d.%%d' %% sys.version_info[:2])" 2^>nul`) do set "CAND_VER=%%P"
if "%CAND_VER%"=="3.12" goto path_python_ok
if "%CAND_VER%"=="3.13" goto path_python_ok
if "%CAND_VER%"=="3.11" goto path_python_ok
exit /b 0
:path_python_ok
for /f "usebackq delims=" %%P in (`python -c "import sys; print(sys.executable)"`) do set "PY_EXE=%%P"
set "PY_VER=%CAND_VER%"
exit /b 0

:check_existing_venv
REM Sets VENV_ACTION to reuse, rebuild or abort.
set "VENV_VER="
for /f "usebackq tokens=1,* delims==" %%A in ("%VENV_DIR%\pyvenv.cfg") do (
    if /i "%%~A"=="version " set "VENV_VER=%%~B"
    if /i "%%~A"=="version_info " set "VENV_VER=%%~B"
)
if not defined VENV_VER set "VENV_VER=unknown"
set "VENV_VER=%VENV_VER: =%"
REM Keep major.minor only (3.12.10 -> 3.12).
set "VENV_MM=unknown"
for /f "tokens=1,2 delims=." %%A in ("%VENV_VER%") do set "VENV_MM=%%A.%%B"
if not exist "%VENV_PY%" (
    echo [!] A venv exists at %VENV_DIR% but has no python.exe; it will be rebuilt.
    set "VENV_ACTION=rebuild"
    exit /b 0
)
if "%VENV_MM%"=="%PY_VER%" (
    set "VENV_ACTION=reuse"
    exit /b 0
)
echo [!] The existing venv was built with Python %VENV_VER%, but this install uses Python %PY_VER%.
echo     A venv built on another Python version can fail with import errors, so it should be rebuilt.
if "%FORCE_REBUILD%"=="1" (
    echo     --rebuild given: rebuilding it.
    set "VENV_ACTION=rebuild"
    exit /b 0
)
if "%DRY_RUN%"=="1" (
    echo [dry-run] Would ask whether to rebuild it ^(or rebuild without asking with --rebuild^).
    set "VENV_ACTION=rebuild"
    exit /b 0
)
set "ANSWER="
set /p "ANSWER=    Rebuild the venv with Python %PY_VER% now? [Y/n] "
echo.
if /i "%ANSWER%"=="n" goto venv_declined
if /i "%ANSWER%"=="no" goto venv_declined
set "VENV_ACTION=rebuild"
exit /b 0
:venv_declined
echo [ERROR] Not rebuilding. Optima will not run reliably in the old venv. Re-run install.bat to
echo         rebuild, or delete %VENV_DIR% yourself first.
set "VENV_ACTION=abort"
exit /b 0

:run
REM %1 = description, rest = command. In dry-run mode only prints the command.
set "DESC=%~1"
shift
set "CMDLINE="
:run_collect
if "%~1"=="" goto run_go
set CMDLINE=%CMDLINE% %1
shift
goto run_collect
:run_go
if "%DRY_RUN%"=="0" goto run_real
echo [dry-run] %DESC%:
echo             %CMDLINE:~1%
exit /b 0
:run_real
echo %DESC%...
call %CMDLINE%
exit /b %errorlevel%

:no_python
echo [ERROR] Python 3.12 was not found ^(3.13 and 3.11 are also accepted^).
echo.
echo         Install it with the Python install manager:   py install 3.12
echo         or download it from:                        https://www.python.org/downloads/
echo.
echo         Then run install.bat again. Nothing was changed; no venv was created.
exit /b 1
