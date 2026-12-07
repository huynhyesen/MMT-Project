@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title MMT Parental Control - Client Agent May Con

:: ========================================================
:: 0. CỐ ĐỊNH THƯ MỤC LÀM VIỆC & TỰ ĐỘNG YÊU CẦU QUYỀN ADMIN
:: ========================================================
cd /d "%~dp0"

set "MMT_AGENT_PAIR="
set "MMT_AGENT_SERVER="
:read_args
if "%~1"=="" goto check_admin
if /i "%~1"=="--pair" (
    set "MMT_AGENT_PAIR=1"
    shift
    goto read_args
)
if /i "%~1"=="--server" (
    if "%~2"=="" (
        echo [LỖI] Thiếu địa chỉ sau --server.
        exit /b 1
    )
    set "MMT_AGENT_SERVER=%~2"
    shift
    shift
    goto read_args
)
echo Cách dùng: Chay_MayCon.bat [--pair] [--server ĐỊA_CHỈ]
exit /b 1

:check_admin
powershell -NoProfile -Command "if ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { exit 0 }; exit 1"
if errorlevel 1 (
    echo [*] Đang yêu cầu quyền quản trị để quản lý file hosts...
    set "MMT_AGENT_SCRIPT=%~f0"
    set "MMT_AGENT_DIR=%~dp0"
    powershell -NoProfile -Command "$launch = @{FilePath=$env:MMT_AGENT_SCRIPT; WorkingDirectory=$env:MMT_AGENT_DIR; Verb='RunAs'; PassThru=$true}; $launchArgs=@(); if ($env:MMT_AGENT_PAIR) {$launchArgs+='--pair'}; if ($env:MMT_AGENT_SERVER) {$launchArgs+=@('--server',([string][char]34 + $env:MMT_AGENT_SERVER + [char]34))}; if ($launchArgs.Count) {$launch.ArgumentList=$launchArgs}; try {$process = Start-Process @launch -Wait -ErrorAction Stop; exit $process.ExitCode} catch {exit 1}"
    exit /b !errorlevel!
)

cls
echo ========================================================
echo       MMT PARENTAL CONTROL - TRỢ LÝ AN TOÀN MÁY CON
echo ========================================================
echo.

:: ========================================================
:: 1. KIỂM TRA PYTHON (Tránh bẫy Microsoft Store Alias)
:: ========================================================
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [LỖI] Không tìm thấy Python hợp lệ trên máy tính của bạn!
    echo Vui lòng cài đặt Python 3.11+ và tích chọn "Add python.exe to PATH".
    echo.
    pause
    exit /b 1
)

:: ========================================================
:: 2. TẠO MÔI TRƯỜNG ẢO NẾU CHƯA CÓ (Hoặc bị lỗi)
:: ========================================================
if not exist ".venv\Scripts\python.exe" (
    echo [*] Đang tạo môi trường ảo Python ^(.venv^)...
    python -m venv .venv
    if !errorlevel! neq 0 (
        echo [LỖI] Không thể tạo môi trường ảo! Hãy kiểm tra lại bộ cài Python.
        pause
        exit /b 1
    )
)

:: ========================================================
:: 3. KÍCH HOẠT MÔI TRƯỜNG ẢO
:: ========================================================
call ".venv\Scripts\activate.bat"

:: ========================================================
:: 4. KIỂM TRA VÀ CÀI ĐẶT THƯ VIỆN ĐẦY ĐỦ
:: ========================================================
python -c "from websockets.asyncio.client import connect; import psutil, pywintypes, win32api, win32gui, win32process" >nul 2>&1
if %errorlevel% neq 0 (
    echo [*] Đang cài đặt / cập nhật thư viện cho Agent...
    python -m pip install --upgrade pip >nul 2>&1
    if exist "requirements.txt" (
        python -m pip install -r requirements.txt
    ) else (
        python -m pip install "websockets>=13.0" psutil pywin32
    )
    if !errorlevel! neq 0 (
        echo [LỖI] Cài đặt thư viện thất bại! Vui lòng kiểm tra kết nối Internet.
        pause
        exit /b 1
    )
    python -c "from websockets.asyncio.client import connect; import psutil, pywintypes, win32api, win32gui, win32process" >nul 2>&1
    if !errorlevel! neq 0 (
        echo [LỖI] Không thể nạp thư viện đo thời gian ứng dụng trên Windows.
        pause
        exit /b 1
    )
    echo [OK] Hoàn tất cài đặt thư viện.
    echo.
)

:: ========================================================
:: 5. Dùng địa chỉ đã lưu cho máy đã ghép nối, trừ khi người dùng chỉ định --server.
set "pserver=!MMT_AGENT_SERVER!"
set "pair_needed=!MMT_AGENT_PAIR!"
if not exist "agent\config.local.json" set "pair_needed=1"
if not defined pair_needed goto run_agent
if defined pserver goto read_pairing_code

echo [*] Đang tự động dò tìm máy chủ phụ huynh trong mạng LAN...
set "default_server=http://127.0.0.1:8008"
for /f "usebackq delims=" %%i in (`python -c "from agent.lan_discovery import discover_parent_server; print(discover_parent_server(timeout=2.5) or '')" 2^>nul`) do (
    set "default_server=%%i"
)
set /p "pserver=Địa chỉ máy chủ phụ huynh [!default_server!]: "
if not defined pserver set "pserver=!default_server!"

:read_pairing_code
set "pcode="
set /p "pcode=Nhập mã ghép nối từ Cha Mẹ: "
if not defined pcode (
    echo [LỖI] Mã ghép nối không được để trống.
    exit /b 1
)
python "agent\agent_main.py" --pair-code "!pcode!" --server "!pserver!"
goto cleanup

:run_agent
echo [*] Đang khởi chạy Trợ lý An toàn...
if defined pserver (
    python "agent\agent_main.py" --server "!pserver!"
) else (
    python "agent\agent_main.py"
)

:cleanup
set "agent_status=%errorlevel%"
python -c "from agent.blocker import unblock_all_websites; raise SystemExit(0 if unblock_all_websites() else 1)"
if errorlevel 1 (
    echo [LỖI] Chưa gỡ được mục MMT trong file hosts.
    if "!agent_status!"=="0" set "agent_status=1"
) else (
    ipconfig /flushdns >nul 2>&1
)
pause
exit /b %agent_status%
