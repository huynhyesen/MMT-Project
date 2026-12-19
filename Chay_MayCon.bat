@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title Trợ lý an toàn máy con

:: ========================================================
:: 0. CỐ ĐỊNH THƯ MỤC LÀM VIỆC & TỰ ĐỘNG YÊU CẦU QUYỀN ADMIN
:: ========================================================
cd /d "%~dp0" || exit /b 1

set "AGENT_PAIR="
set "AGENT_SERVER="
:read_args
if "%~1"=="" goto check_admin
if /i "%~1"=="--pair" (
    set "AGENT_PAIR=1"
    shift
    goto read_args
)
if /i "%~1"=="--server" goto read_server
echo Cách dùng: Chay_MayCon.bat [--pair] [--server ĐỊA_CHỈ]
exit /b 1

:read_server
set "AGENT_SERVER=%~2"
if not defined AGENT_SERVER goto missing_server
if "!AGENT_SERVER:~0,2!"=="--" goto missing_server
shift
shift
goto read_args

:missing_server
echo [LỖI] Thiếu địa chỉ sau --server.
exit /b 1

:check_admin
powershell -NoProfile -Command "if ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 }; exit 1"
if errorlevel 1 (
    echo [*] Đang yêu cầu quyền quản trị để áp dụng quy tắc ứng dụng...
    set "AGENT_SCRIPT=%~f0"
    set "AGENT_DIR=%~dp0"
    powershell -NoProfile -Command "$launch = @{FilePath=$env:AGENT_SCRIPT; WorkingDirectory=$env:AGENT_DIR; Verb='RunAs'; PassThru=$true}; $launchArgs=@(); if ($env:AGENT_PAIR) {$launchArgs+='--pair'}; if ($env:AGENT_SERVER) {$launchArgs+=@('--server',([string][char]34 + $env:AGENT_SERVER + [char]34))}; if ($launchArgs.Count) {$launch.ArgumentList=$launchArgs}; try {$process = Start-Process @launch -Wait -ErrorAction Stop; exit $process.ExitCode} catch {exit 1}"
    exit /b !errorlevel!
)

cls
echo ========================================================
echo       TRỢ LÝ AN TOÀN MÁY CON
echo ========================================================
echo.

set "AGENT_PYTHON=.venv\Scripts\python.exe"
if not exist "%AGENT_PYTHON%" (
    python --version >nul 2>&1
    if errorlevel 1 (
        echo [LỖI] Hãy cài Python 3.11 trở lên và chọn "Add python.exe to PATH".
        pause
        exit /b 1
    )
    echo [*] Đang tạo môi trường ảo Python ^(.venv^)...
    python -m venv .venv
    if errorlevel 1 (
        echo [LỖI] Không thể tạo môi trường ảo! Hãy kiểm tra lại bộ cài Python.
        pause
        exit /b 1
    )
)

call :check_agent_dependencies
if errorlevel 1 (
    echo [*] Đang cài đặt / cập nhật thư viện cho Agent...
    "%AGENT_PYTHON%" -m pip install -r requirements.txt
    if errorlevel 1 (
        echo [LỖI] Cài đặt thư viện thất bại! Vui lòng kiểm tra kết nối Internet.
        pause
        exit /b 1
    )
    call :check_agent_dependencies
    if errorlevel 1 (
        echo [LỖI] Không thể nạp thư viện đo thời gian ứng dụng trên Windows.
        pause
        exit /b 1
    )
    echo [OK] Hoàn tất cài đặt thư viện.
    echo.
)

:: Dùng địa chỉ đã lưu cho máy đã ghép nối, trừ khi người dùng chỉ định --server.
if not exist "agent\config.local.json" set "AGENT_PAIR=1"
if not defined AGENT_PAIR goto run_agent
if defined AGENT_SERVER goto read_pairing_code

echo [*] Đang tự động dò tìm máy chủ phụ huynh trong mạng LAN...
set "default_server=http://127.0.0.1:8008"
for /f "usebackq delims=" %%i in (`%AGENT_PYTHON% -c "from agent.lan_discovery import discover_parent_server; print(discover_parent_server(timeout=2.5) or '')" 2^>nul`) do (
    set "default_server=%%i"
)
set /p "AGENT_SERVER=Địa chỉ máy chủ phụ huynh [!default_server!]: "
if not defined AGENT_SERVER set "AGENT_SERVER=!default_server!"

:read_pairing_code
set "pcode="
set /p "pcode=Nhập mã ghép nối từ Cha Mẹ: "
if not defined pcode (
    echo [LỖI] Mã ghép nối không được để trống.
    exit /b 1
)
"%AGENT_PYTHON%" "agent\agent_main.py" --pair-code "!pcode!" --server "!AGENT_SERVER!"
goto agent_exit

:run_agent
echo [*] Đang khởi chạy Trợ lý An toàn...
if defined AGENT_SERVER (
    "%AGENT_PYTHON%" "agent\agent_main.py" --server "!AGENT_SERVER!"
) else (
    "%AGENT_PYTHON%" "agent\agent_main.py"
)

:agent_exit
set "agent_status=%errorlevel%"
pause
exit /b %agent_status%

:check_agent_dependencies
"%AGENT_PYTHON%" -c "from websockets.asyncio.client import connect; import psutil, pywintypes, win32api, win32gui, win32process" >nul 2>&1
exit /b %errorlevel%
