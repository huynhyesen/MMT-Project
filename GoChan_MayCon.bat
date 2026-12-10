@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
title Gỡ chặn máy con
cd /d "%~dp0" || exit /b 1

powershell -NoProfile -Command "if ([Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {exit 0}; exit 1"
if errorlevel 1 (
    echo [*] Đang yêu cầu quyền quản trị để sửa file hosts...
    set "RECOVERY_SCRIPT=%~f0"
    set "RECOVERY_DIR=%~dp0"
    powershell -NoProfile -Command "try {$process = Start-Process -FilePath $env:RECOVERY_SCRIPT -WorkingDirectory $env:RECOVERY_DIR -Verb RunAs -Wait -PassThru -ErrorAction Stop; exit $process.ExitCode} catch {exit 1}"
    exit /b !errorlevel!
)

set "PYTHON=python"
if exist ".venv\Scripts\python.exe" set "PYTHON=.venv\Scripts\python.exe"
"%PYTHON%" --version >nul 2>&1
if errorlevel 1 (
    echo [LỖI] Không tìm thấy Python.
    pause
    exit /b 1
)

echo [*] Đang xóa các mục chặn của ứng dụng trong tệp hosts...
"%PYTHON%" -c "from agent.blocker import unblock_all_websites; raise SystemExit(0 if unblock_all_websites() else 1)"
if errorlevel 1 (
    echo [LỖI] Chưa gỡ được các mục chặn của ứng dụng trong tệp hosts.
    pause
    exit /b 1
)
ipconfig /flushdns >nul 2>&1
echo [OK] Đã gỡ các mục chặn của ứng dụng trong tệp hosts.
pause
exit /b 0
