@echo off
title Revathi Medicals - Free WhatsApp Bot
cd /d "%~dp0"

if not exist ".env" (
  echo Creating .env from .env.example...
  copy ".env.example" ".env" >nul
  echo Please edit whatsapp-bot\.env to set BOT_API_KEY and APP_URL if needed.
)

if not exist "node_modules" (
  echo Installing free WhatsApp bot packages (first time only)...
  call npm install
  if errorlevel 1 (
    echo Failed to install dependencies. Make sure Node.js is installed.
    pause
    exit /b 1
  )
)

echo Opening QR dashboard in browser in 3 seconds...
start "" cmd /c "timeout /t 3 /nobreak >nul && start http://localhost:3001/qr"
node index.js
pause
