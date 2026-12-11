@echo off
title OfficeHub WhatsApp Edition Launcher
echo ===================================================
echo   OfficeHub v2 - Installing & Starting Servers
echo ===================================================

if not exist "backend\node_modules" (
    echo [1/2] Installing Backend packages...
    cd backend && call npm install && cd ..
)

if not exist "frontend\node_modules" (
    echo [2/2] Installing Frontend packages...
    cd frontend && call npm install && cd ..
)

echo Starting Backend (Port 4000) and Frontend (Port 5173)...
start "OfficeHub Backend" cmd /k "cd backend && npm start"
start "OfficeHub Frontend" cmd /k "cd frontend && npm run dev"

echo.
echo Open http://localhost:5173 in your browser.
echo Default Login: admin@office.com  /  admin123
pause
