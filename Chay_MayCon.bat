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
set "AGENT_SETUP_STATUS="
rem Keep the setup lock open. Setup commands send visible diagnostics to stdout.
(
    call :prepare_agent_environment
    set "AGENT_SETUP_STATUS=!errorlevel!"
) 2>".venv-setup.lock"
if not defined AGENT_SETUP_STATUS echo [LOI] Khong mo duoc .venv-setup.lock. Kiem tra quyen ghi hoac dong launcher dang cai thu vien.
if not "!AGENT_SETUP_STATUS!"=="0" (
    pause
    exit /b 1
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

:prepare_agent_environment
if exist "%AGENT_PYTHON%" (
    call :check_agent_dependencies >nul 2>&1
    if not errorlevel 1 exit /b 0
    call :check_agent_pip >nul 2>&1
    if not errorlevel 1 goto install_agent_dependencies
)

set "AGENT_BOOTSTRAP=python"
call :check_agent_bootstrap
if errorlevel 1 (
    set "AGENT_BOOTSTRAP=py -3"
    call :check_agent_bootstrap
    if errorlevel 1 (
        echo [LOI] Can Python 3.11 tro len co venv va pip. Cai Python va bat "Add python.exe to PATH".
        exit /b 1
    )
)

if exist ".venv" (
    set "AGENT_VENV_BACKUP=.venv-backup-!RANDOM!-!RANDOM!"
    ren ".venv" "!AGENT_VENV_BACKUP!" 2>&1
    if errorlevel 1 (
        echo [LOI] Khong doi ten duoc .venv. Hay dong tien trinh Python dang dung thu muc nay va thu lai.
        exit /b 1
    )
    echo [*] Da luu moi truong Python cu tai !AGENT_VENV_BACKUP!.
)

echo [*] Dang tao moi truong Python moi .venv...
%AGENT_BOOTSTRAP% -I -m venv .venv 2>&1
if errorlevel 1 (
    echo [LOI] Khong tao duoc .venv. Xem loi Python phia tren de kiem tra bo cai.
    exit /b 1
)
call :check_agent_pip 2>&1
if errorlevel 1 (
    echo [LOI] pip trong .venv moi khong khoi dong duoc. Hay kiem tra bo cai Python.
    exit /b 1
)

:install_agent_dependencies
echo [*] Dang cai dat thu vien cho Agent...
"%AGENT_PYTHON%" -I -m pip install -r requirements.txt 2>&1
if errorlevel 1 (
    echo [LOI] Cai thu vien that bai. Xem thong bao loi pip phia tren.
    exit /b 1
)
call :check_agent_dependencies 2>&1
if errorlevel 1 (
    echo [LOI] Khong nap duoc thu vien Agent. Xem traceback phia tren.
    exit /b 1
)
echo [OK] Da cai dat thu vien Agent.
exit /b 0

:check_agent_bootstrap
%AGENT_BOOTSTRAP% -I -c "import ensurepip, sys, venv; raise SystemExit(0 if sys.version_info[:2] >= (3, 11) and sys.prefix == sys.base_prefix else 1)" >nul 2>&1
exit /b %errorlevel%

:check_agent_pip
"%AGENT_PYTHON%" -I -m pip --version
exit /b %errorlevel%

:check_agent_dependencies
"%AGENT_PYTHON%" -c "from websockets.asyncio.client import connect; import psutil, pywintypes, win32api, win32gui, win32process"
exit /b %errorlevel%
