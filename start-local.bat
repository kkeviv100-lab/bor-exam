@echo off
title ExamDesk - Local Wi-Fi CBT Exam Server
echo ============================================================
echo   ExamDesk - Local Network Objective Test Server
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js is not installed. Please install Node.js 20+ from https://nodejs.org
  pause
  exit /b 1
)

if exist node_modules goto start_server
echo Installing dependencies - first time only...
call npm install --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] npm install failed.
  pause
  exit /b 1
)

:start_server
echo.
echo Starting ExamDesk on all Wi-Fi / LAN interfaces - Port 3000...
echo Press Ctrl+C to stop the server.
echo.
set DISABLE_HMR=true
set USE_ESBUILD_FALLBACK=true
call npm run dev
pause
