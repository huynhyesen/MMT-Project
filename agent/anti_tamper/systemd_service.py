import json
import os
import sys
import platform
import subprocess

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
ExecStart=:{python_path} {agent_script}
Restart=always
RestartSec=2s
KillMode=control-group
StandardOutput=journal
StandardError=journal
Environment=PYTHONUNBUFFERED=1

# Lớp bảo vệ bổ sung chống can thiệp từ người dùng thường
ProtectSystem=full
ProtectHome=read-only

[Install]
WantedBy=multi-user.target
"""

def generate_service_file(working_dir: str = "", python_path: str = "") -> str:
    """Tạo nội dung file cấu hình Systemd unit."""
    base_dir = working_dir or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    py_bin = python_path or sys.executable
    agent_script = os.path.join(base_dir, "agent", "agent_main.py")

    return SYSTEMD_TEMPLATE.format(
        working_dir=base_dir.replace("%", "%%"),
        python_path=json.dumps(py_bin.replace("%", "%%"), ensure_ascii=False),
        agent_script=json.dumps(agent_script.replace("%", "%%"), ensure_ascii=False),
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

    content = generate_service_file()
    service_name, service_path = service_unit()
    try:
        with open(service_path, "w", encoding="utf-8") as f:
            f.write(content)
        print(f"✅ Đã tạo file dịch vụ tại: {service_path}")

        # Nạp lại daemon và kích hoạt
        subprocess.run(["systemctl", "daemon-reload"], check=True)
        subprocess.run(["systemctl", "enable", "--now", service_name], check=True)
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
        install_systemd_daemon()
    elif len(sys.argv) > 1 and sys.argv[1] == "--uninstall":
        uninstall_systemd_daemon()
    else:
        print("Mẫu file dịch vụ Systemd sẽ tạo:\n")
        print(generate_service_file())
