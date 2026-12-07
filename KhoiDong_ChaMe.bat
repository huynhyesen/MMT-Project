@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title MMT Parental Control - Khoi Dong May Cha Me

:: 0. Cố định thư mục làm việc về đúng thư mục chứa file .bat
cd /d "%~dp0"
cls

echo ========================================================
echo       MMT PARENTAL CONTROL - TRẠM ĐIỀU KHIỂN CHA MẸ
echo ========================================================
echo.

:: 1. Kiểm tra Python (Tránh bẫy Microsoft Store Alias trên Windows 10/11)
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [LỖI] Không tìm thấy Python hợp lệ trên máy tính của bạn!
    echo Vui lòng tải và cài đặt Python 3.11+ từ https://www.python.org/
    echo Lưu ý: Nhớ tích chọn "Add python.exe to PATH" khi cài đặt.
    echo.
    pause
    exit /b 1
)

:: 2. Tạo môi trường ảo nếu chưa có (hoặc bị hỏng)
if not exist ".venv\Scripts\python.exe" (
    echo [*] Đang tạo môi trường ảo Python ^(.venv^)...
    python -m venv .venv
    if !errorlevel! neq 0 (
        echo [LỖI] Không thể tạo môi trường ảo! Vui lòng kiểm tra lại bộ cài đặt Python.
        pause
        exit /b 1
    )
)

:: 3. Kích hoạt môi trường ảo
call ".venv\Scripts\activate.bat"

:: 4. Kiểm tra và cài đặt thư viện nếu thiếu
python -c "import fastapi, uvicorn, sqlalchemy, pydantic, websockets, psutil, tzdata" >nul 2>&1
if errorlevel 1 (
    echo [*] Đang cài đặt thư viện cho Server...
    python -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [LỖI] Cài đặt thư viện thất bại.
        pause
        exit /b 1
    )
)

:: Chạy trong cửa sổ này để Ctrl+C dừng đúng tiến trình vừa khởi động.
".venv\Scripts\python.exe" -m backend.serve --open-browser
set "server_status=%errorlevel%"
if not "%server_status%"=="0" pause
exit /b %server_status%
