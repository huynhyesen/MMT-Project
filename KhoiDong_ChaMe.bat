@echo off
setlocal
chcp 65001 >nul
title Tram Phu Huynh

:: 0. Co dinh thu muc lam viec ve dung thu muc chua file .bat
cd /d "%~dp0" || exit /b 1
cls

echo ========================================================
echo       TRAM PHU HUYNH
echo ========================================================
echo.

set "SERVER_PYTHON=.venv\Scripts\python.exe"
if not exist "%SERVER_PYTHON%" (
    python --version >nul 2>&1
    if errorlevel 1 (
        echo [LOI] Hay cai Python 3.11 tro len va chon "Add python.exe to PATH".
        pause
        exit /b 1
    )
    echo [*] Dang tao moi truong ao Python ^(.venv^)...
    python -m venv .venv
    if errorlevel 1 (
        echo [LOI] Khong the tao moi truong ao! Vui long kiem tra lai bo cai dat Python.
        pause
        exit /b 1
    )
)

"%SERVER_PYTHON%" -c "import fastapi, uvicorn, sqlalchemy, pydantic, websockets, psutil, tzdata" >nul 2>&1
if errorlevel 1 (
    echo [*] Dang cai dat thu vien cho Server...
    "%SERVER_PYTHON%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [LOI] Cai dat thu vien that bai.
        pause
        exit /b 1
    )
)

:: Chay trong cua so nay de Ctrl+C dung dung tien trinh vua khoi dong.
"%SERVER_PYTHON%" -m backend.serve --open-browser
set "server_status=%errorlevel%"
if not "%server_status%"=="0" pause
exit /b %server_status%
