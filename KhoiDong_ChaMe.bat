@echo off
setlocal
chcp 65001 >nul
title Trạm Phụ Huynh

:: 0. Cố định thư mục làm việc về đúng thư mục chứa file .bat
cd /d "%~dp0" || exit /b 1
cls

echo ========================================================
echo       TRẠM PHỤ HUYNH
echo ========================================================
echo.

set "SERVER_PYTHON=.venv\Scripts\python.exe"
if not exist "%SERVER_PYTHON%" (
    python --version >nul 2>&1
    if errorlevel 1 (
        echo [LỖI] Hãy cài Python 3.11 trở lên và chọn "Add python.exe to PATH".
        pause
        exit /b 1
    )
    echo [*] Đang tạo môi trường ảo Python ^(.venv^)...
    python -m venv .venv
    if errorlevel 1 (
        echo [LỖI] Không thể tạo môi trường ảo! Vui lòng kiểm tra lại bộ cài đặt Python.
        pause
        exit /b 1
    )
)

"%SERVER_PYTHON%" -c "import fastapi, uvicorn, sqlalchemy, pydantic, websockets, psutil, tzdata" >nul 2>&1
if errorlevel 1 (
    echo [*] Đang cài đặt thư viện cho Server...
    "%SERVER_PYTHON%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [LỖI] Cài đặt thư viện thất bại.
        pause
        exit /b 1
    )
)

:: Chạy trong cửa sổ này để Ctrl+C dừng đúng tiến trình vừa khởi động.
"%SERVER_PYTHON%" -m backend.serve --open-browser
set "server_status=%errorlevel%"
if not "%server_status%"=="0" pause
exit /b %server_status%
