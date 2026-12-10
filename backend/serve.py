"""Interactive entry point for the parent launchers."""

import argparse
import getpass
import os
import socket
import subprocess
import threading
import webbrowser

import uvicorn


def open_dashboard(url):
    sudo_user = os.getenv("SUDO_USER")
    if os.name == "posix" and os.geteuid() == 0 and sudo_user:
        subprocess.run(
            ["sudo", "-u", sudo_user, "xdg-open", url], check=False,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
    else:
        webbrowser.open(url)


class ParentServer(uvicorn.Server):
    async def startup(self, sockets=None):
        await super().startup(sockets=sockets)
        if not self.started or self.should_exit:
            return

        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as network:
                network.connect(("8.8.8.8", 80))
                lan_ip = network.getsockname()[0]
        except OSError:
            lan_ip = "127.0.0.1"

        port = self.config.port
        parent_url = f"http://localhost:{port}/parent/"
        print(f"Trạm Phụ Huynh trên máy này: {parent_url}")
        print(f"Trạm Phụ Huynh trong mạng LAN: http://{lan_ip}:{port}/parent/")
        print(f"Góc Của Con trong mạng LAN: http://{lan_ip}:{port}/child/")
        print("Nhấn Ctrl+C để dừng Backend.")
        threading.Thread(target=open_dashboard, args=(parent_url,), daemon=True).start()


def main():
    parser = argparse.ArgumentParser(description="Khởi động máy chủ quản lý máy con.")
    parser.add_argument("--open-browser", action="store_true", help="Mở Trạm Phụ Huynh sau khi Backend sẵn sàng.")
    options = parser.parse_args()
    if not os.getenv("PARENT_PASSWORD"):
        password = getpass.getpass("Đặt mật khẩu cho tài khoản parent: ")
        if not password:
            raise SystemExit("Cần đặt mật khẩu phụ huynh.")
        os.environ["PARENT_PASSWORD"] = password
    config = uvicorn.Config("backend.app.main:app", host="0.0.0.0", port=8008)
    server_class = ParentServer if options.open_browser else uvicorn.Server
    server = server_class(config)
    server.run()
    return 0 if server.started else 1


if __name__ == "__main__":
    raise SystemExit(main())
