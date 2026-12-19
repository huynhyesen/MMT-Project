import json
import os
import sys
import platform
import subprocess
from pathlib import Path

if __package__:
    from .linux_runtime import require_admin_owned, validate_runtime
else:
    from linux_runtime import require_admin_owned, validate_runtime

SERVICE_NAME = "parental-control-agent.service"
SYSTEMD_PATH = f"/etc/systemd/system/{SERVICE_NAME}"
LEGACY_SYSTEMD_PATH = "/etc/systemd/system/mmt-agent.service"

SYSTEMD_TEMPLATE = """[Unit]
Description=Trợ lý an toàn máy con
After=network.target network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory={working_dir}
ExecStart=:{python_path} -u -E -s {agent_script}
Restart=always
RestartSec=2s
KillMode=control-group
StandardOutput=journal
StandardError=journal
Environment={hosts_environment}

# Lớp bảo vệ bổ sung chống can thiệp từ người dùng thường
ProtectSystem=full
ProtectHome=read-only
ReadWritePaths={hosts_path} {agent_dir}

[Install]
WantedBy=multi-user.target
"""

def generate_service_file(working_dir: str = "", python_path: str = "", hosts_path: str = "/etc/hosts") -> str:
    """Tạo nội dung file cấu hình Systemd unit."""
    base_dir = working_dir or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    py_bin = python_path or os.path.join(base_dir, ".venv", "bin", "python3")
    agent_script = os.path.join(base_dir, "agent", "agent_main.py")

    def systemd_arg(value):
        return json.dumps(value.replace("%", "%%"), ensure_ascii=False)

    return SYSTEMD_TEMPLATE.format(
        working_dir=base_dir.replace("%", "%%"),
        python_path=systemd_arg(py_bin),
        agent_script=systemd_arg(agent_script),
        agent_dir=systemd_arg(os.path.dirname(agent_script)),
        hosts_path=systemd_arg(hosts_path),
        hosts_environment=systemd_arg(f"HOSTS_PATH={hosts_path}"),
    )

def service_unit():
    # Reuse an existing unit when upgrading so two Agent processes cannot run together.
    if not os.path.exists(SYSTEMD_PATH) and os.path.exists(LEGACY_SYSTEMD_PATH):
        return os.path.basename(LEGACY_SYSTEMD_PATH), LEGACY_SYSTEMD_PATH
    return SERVICE_NAME, SYSTEMD_PATH

def install_systemd_daemon() -> bool:
    """
    Cài đặt Agent thành Systemd Daemon chạy ngầm trên Linux.
    Yêu cầu quyền root.
    """
    if platform.system() != "Linux":
        print("⚠️ Tính năng Systemd Daemon chỉ khả dụng trên hệ điều hành Linux.")
        return False

    if os.geteuid() != 0:
        print("⚠️ Vui lòng chạy lệnh với quyền Root (sudo) để cài đặt dịch vụ hệ thống.")
        return False

    try:
        base_dir = Path(__file__).resolve().parents[2]
        py_bin = base_dir / ".venv" / "bin" / "python3"
        hosts_path = Path(os.getenv("HOSTS_PATH") or "/etc/hosts").resolve(strict=True)
        require_admin_owned(hosts_path)
        validate_runtime(base_dir, py_bin)
        with (base_dir / "agent" / "config.local.json").open(encoding="utf-8") as file:
            if not json.load(file).get("device_credential"):
                raise ValueError("Hãy ghép nối máy con trước khi cài dịch vụ.")
        content = generate_service_file(str(base_dir), str(py_bin), str(hosts_path))
        service_name, service_path = service_unit()
        with open(service_path, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"✅ Đã tạo file dịch vụ tại: {service_path}")

        # Nạp lại daemon và kích hoạt
        subprocess.run(["systemctl", "daemon-reload"], check=True)
        subprocess.run(["systemctl", "enable", service_name], check=True)
        subprocess.run(["systemctl", "restart", service_name], check=True)
        print("🚀 [SYSTEMD] Trợ lý an toàn máy con đã được kích hoạt.")
        return True
    except Exception as e:
        print(f"❌ Lỗi cài đặt Systemd service: {e}")
        return False

def uninstall_systemd_daemon() -> bool:
    """Gỡ bỏ dịch vụ Systemd."""
    if platform.system() != "Linux" or os.geteuid() != 0:
        print("⚠️ Cần quyền Root để gỡ bỏ dịch vụ.")
        return False
    service_name, service_path = service_unit()
    try:
        subprocess.run(["systemctl", "stop", service_name], check=False)
        subprocess.run(["systemctl", "disable", service_name], check=False)
        if os.path.exists(service_path):
            os.remove(service_path)
        subprocess.run(["systemctl", "daemon-reload"], check=False)
        print("✅ Đã gỡ bỏ dịch vụ Systemd thành công.")
        return True
    except Exception as e:
        print(f"❌ Lỗi khi gỡ dịch vụ: {e}")
        return False

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--install":
        sys.exit(0 if install_systemd_daemon() else 1)
    elif len(sys.argv) > 1 and sys.argv[1] == "--uninstall":
        sys.exit(0 if uninstall_systemd_daemon() else 1)
    else:
        print("Mẫu file dịch vụ Systemd sẽ tạo:\n")
        print(generate_service_file())
