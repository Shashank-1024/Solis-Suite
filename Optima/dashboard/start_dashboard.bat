@echo off
echo =====================================================
echo  Optima Dashboard v0.10.0
echo =====================================================
echo.
echo Starting dashboard at http://localhost:7842
echo Press Ctrl+C to stop.
echo.
cd /d "%~dp0.."
venv\Scripts\python.exe dashboard\dashboard.py
pause
