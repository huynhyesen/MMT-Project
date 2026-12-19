import os
import sys
from ntpath import join as windows_join

WINDOWS_SERVICE_NAME = "ParentalControlAgent"
WINDOWS_DISPLAY_NAME = "Trợ lý an toàn máy con"
LEGACY_SERVICE_NAME = "MMTAgentService"


def run_service(service_name):
    import asyncio
    from pathlib import Path
    from threading import Event

    import servicemanager
    import win32service
    import win32serviceutil

    agent_dir = Path(__file__).resolve().parents[1]
    os.chdir(agent_dir.parent)
    sys.path.append(str(agent_dir))

    class AgentService(win32serviceutil.ServiceFramework):
        _svc_name_ = service_name
        _svc_display_name_ = WINDOWS_DISPLAY_NAME

        def __init__(self, args):
            super().__init__(args)
            self.stop_requested = Event()
            self.task = None

        def SvcStop(self):
            self.ReportServiceStatus(win32service.SERVICE_STOP_PENDING, waitHint=15000)
            self.stop_requested.set()
            current = self.task
            if current is not None:
                loop, task = current
                try:
                    loop.call_soon_threadsafe(task.cancel)
                except RuntimeError:
                    if not loop.is_closed():
                        raise

        def SvcShutdown(self):
            self.SvcStop()

        async def run_agent(self):
            from agent_main import main
            from cloud_sync import load_agent_config

            if self.stop_requested.is_set():
                return
            if not load_agent_config().get("device_credential"):
                raise RuntimeError("Hãy ghép nối máy con trước khi chạy dịch vụ.")
            task = asyncio.create_task(main())
            self.task = (asyncio.get_running_loop(), task)
            if self.stop_requested.is_set():
                task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                if not self.stop_requested.is_set():
                    raise
            finally:
                self.task = None
            if not self.stop_requested.is_set():
                raise RuntimeError("Agent đã dừng ngoài yêu cầu của dịch vụ.")

        def SvcDoRun(self):
            asyncio.run(self.run_agent())

    servicemanager.Initialize()
    servicemanager.PrepareToHostSingle(AgentService)
    servicemanager.StartServiceCtrlDispatcher()


def generate_windows_install_script(working_dir: str = "", python_path: str = "") -> str:
    """Tạo lệnh PowerShell để đăng ký Windows Service và cấu hình chống tắt (Auto-Restart)."""
    base_dir = working_dir or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    py_bin = python_path or sys.executable
    service_script = windows_join(base_dir, "agent", "anti_tamper", "windows_service.py")

    def powershell_string(value):
        return "'" + value.replace("'", "''") + "'"

    ps_script = rf"""# ========================================================
# Script cài đặt dịch vụ Windows với cơ chế chống tắt
# Chạy script này bằng PowerShell (Run as Administrator)
# ========================================================

$ErrorActionPreference = 'Stop'
$ServiceName = '{WINDOWS_SERVICE_NAME}'
$DisplayName = '{WINDOWS_DISPLAY_NAME}'
$ProjectRoot = {powershell_string(base_dir)}
$Python = {powershell_string(py_bin)}
$ServiceScript = {powershell_string(service_script)}

function Assert-ProgramFilesPath([string]$Path) {{
    $item = Get-Item -LiteralPath $Path -Force
    foreach ($root in @($env:ProgramFiles, ${{env:ProgramFiles(x86)}}, $env:ProgramW6432)) {{
        if ($root -and $item.FullName.StartsWith($root.TrimEnd('\') + '\', [System.StringComparison]::OrdinalIgnoreCase)) {{
            for ($entry = $item; $entry -and $entry.FullName -ne $root; $entry = Get-Item -LiteralPath (Split-Path -Parent $entry.FullName) -Force) {{
                if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {{
                    throw "Đường dẫn dịch vụ dùng liên kết hoặc chuyển hướng: $($entry.FullName)"
                }}
            }}
            return
        }}
    }}
    throw "Hãy cài mã Agent và Python trong Program Files bằng tài khoản quản trị. Đường dẫn hiện tại: $Path"
}}

Assert-ProgramFilesPath $ProjectRoot
Assert-ProgramFilesPath $Python
Assert-ProgramFilesPath $ServiceScript
$ConfigPath = Join-Path $ProjectRoot 'agent\config.local.json'
$config = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
if (-not $config.device_credential) {{ throw 'Hãy ghép nối máy con trước khi cài dịch vụ.' }}

& $Python -I -c 'import servicemanager, win32serviceutil; import psutil; from websockets.asyncio.client import connect'
if ($LASTEXITCODE -ne 0) {{ throw 'Môi trường Python của dịch vụ thiếu thư viện. Hãy chạy launcher để cài đặt.' }}

Write-Host "1. Đang tạo dịch vụ $DisplayName..." -ForegroundColor Cyan

# Dùng tên dịch vụ đã đăng ký để tránh chạy hai Agent khi cập nhật
$existing = Get-Service -Name $ServiceName -ErrorAction SilentlyContinue
if (-not $existing) {{
    $existing = Get-Service -Name '{LEGACY_SERVICE_NAME}' -ErrorAction SilentlyContinue
    if ($existing) {{
        $ServiceName = $existing.Name
    }}
}}
$BinaryPath = '"' + $Python + '" -I "' + $ServiceScript + '" --service ' + $ServiceName
if ($existing) {{
    if ($existing.Status -ne 'Stopped') {{
        Stop-Service -InputObject $existing
        $existing.WaitForStatus('Stopped', [TimeSpan]::FromSeconds(30))
    }}
    $existingService = Get-CimInstance Win32_Service -Filter "Name = '$ServiceName'"
    $result = Invoke-CimMethod -InputObject $existingService -MethodName Change -Arguments @{{PathName=$BinaryPath; StartMode='Automatic'; DisplayName=$DisplayName}}
    if ($result.ReturnValue -ne 0) {{ throw "Không thể cập nhật dịch vụ ($($result.ReturnValue))." }}
}} else {{
    New-Service -Name $ServiceName -DisplayName $DisplayName -BinaryPathName $BinaryPath -StartupType Automatic | Out-Null
}}

# Cấu hình Cơ chế Chống Tắt (Recovery Failure Actions):
# Nếu tiến trình bị tắt qua Task Manager hoặc gặp sự cố:
# Lần 1: Tự động khởi động lại sau 1 giây
# Lần 2: Tự động khởi động lại sau 2 giây
# Các lần sau: Tự động khởi động lại sau 5 giây
$ServiceControl = Join-Path $env:SystemRoot 'System32\sc.exe'
& $ServiceControl failure $ServiceName reset= 86400 actions= restart/1000/restart/2000/restart/5000
if ($LASTEXITCODE -ne 0) {{ throw "Không thể cấu hình khôi phục dịch vụ ($LASTEXITCODE)." }}
& $ServiceControl failureflag $ServiceName 1
if ($LASTEXITCODE -ne 0) {{ throw "Không thể cấu hình khôi phục khi Agent thoát lỗi ($LASTEXITCODE)." }}

# Khởi động dịch vụ ngay lập tức
Start-Service -Name $ServiceName
(Get-Service -Name $ServiceName).WaitForStatus('Running', [TimeSpan]::FromSeconds(30))
Write-Host "✅ Dịch vụ $DisplayName đã được cài đặt và đang chạy ngầm an toàn!" -ForegroundColor Green
"""
    return ps_script

def install_windows_service():
    """Tạo file script cài đặt Windows Service."""
    out_path = os.path.join(os.path.dirname(__file__), "install_windows_service.ps1")
    script_content = generate_windows_install_script()
    with open(out_path, "w", encoding="utf-8-sig") as f:
        f.write(script_content)
    print(f"✅ Đã tạo file cài đặt Windows Service tại: {out_path}")
    print("👉 Hướng dẫn: Mở PowerShell với quyền Administrator và chạy:")
    print(f"   powershell -NoProfile -File \"{out_path}\"")

if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--service" and sys.argv[2] in {WINDOWS_SERVICE_NAME, LEGACY_SERVICE_NAME}:
        run_service(sys.argv[2])
    else:
        install_windows_service()
