@echo off
cd /d "%~dp0.."
set "OPTIMA_VER=?"
for /f "usebackq delims=" %%V in (`venv\Scripts\python.exe -c "from version import VERSION; print(VERSION)" 2^>nul`) do set "OPTIMA_VER=%%V"
echo =====================================================
echo  Optima Dashboard v%OPTIMA_VER%
echo =====================================================
echo.
echo Starting dashboard at http://localhost:7842
echo Press Ctrl+C to stop.
echo.
venv\Scripts\python.exe dashboard\dashboard.py
pause
