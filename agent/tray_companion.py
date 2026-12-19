import os
import sys
import threading
import time
import urllib.request
import json
import webbrowser
from cloud_sync import child_dashboard_url, device_headers
from typing import Optional

_tray_stopped = threading.Event()
_app_notice_lock = threading.Lock()
_app_notice = None
_app_notices_suppressed = False


def show_app_block_notice(app_name, reason):
    """Queue the latest blocked-app notice for the desktop UI thread."""
    global _app_notice
    with _app_notice_lock:
        if not _app_notices_suppressed and not _tray_stopped.is_set():
            _app_notice = (app_name, reason)


def set_app_notices_suppressed(suppressed):
    """Hide app notices while the machine has an active lock."""
    global _app_notice, _app_notices_suppressed
    with _app_notice_lock:
        _app_notices_suppressed = suppressed
        if suppressed:
            _app_notice = None


def _watch_app_notices(root, tk):
    popup = tk.Toplevel(root)
    popup.withdraw()
    popup.title("Ứng dụng đã bị chặn")
    popup.resizable(False, False)
    popup.configure(bg="#0f172a", padx=20, pady=16)

    app_label = tk.Label(popup, bg="#0f172a", fg="#f8fafc", font=("Arial", 12, "bold"), wraplength=300)
    app_label.pack(anchor="w")
    reason_label = tk.Label(popup, bg="#0f172a", fg="#cbd5e1", justify="left", wraplength=300)
    reason_label.pack(anchor="w", pady=(6, 12))
    displayed = None

    def dismiss():
        global _app_notice
        with _app_notice_lock:
            if _app_notice is displayed:
                _app_notice = None
        popup.withdraw()

    tk.Button(popup, text="Đóng", command=dismiss).pack(anchor="e")
    popup.protocol("WM_DELETE_WINDOW", dismiss)
    popup.bind("<Escape>", lambda event: dismiss())

    def refresh():
        nonlocal displayed
        if _tray_stopped.is_set():
            root.destroy()
            return
        with _app_notice_lock:
            notice = _app_notice
        if notice is not displayed:
            displayed = notice
            if notice is None:
                popup.withdraw()
            else:
                app_name, reason = notice
                app_label.configure(text=app_name)
                reason_label.configure(text=reason)
                popup.update_idletasks()
                x = max(0, root.winfo_screenwidth() - popup.winfo_reqwidth() - 28)
                y = max(0, root.winfo_screenheight() - popup.winfo_reqheight() - 110)
                popup.geometry(f"+{x}+{y}")
                popup.deiconify()
        root.after(100, refresh)

    root.after_idle(refresh)


def start_tray_companion(backend_url: str = "http://127.0.0.1:8008") -> Optional[threading.Thread]:
    """
    Khởi chạy tiện ích khay hệ thống / widget nhỏ ở góc dưới màn hình máy con.
    Hiển thị thời gian còn lại theo thời gian thực và cho phép con 1-click mở Góc Của Con.
    """
    backend_url = backend_url.rstrip("/")

    if sys.platform != "win32" and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        return None

    _tray_stopped.clear()

    def open_child_dashboard():
        webbrowser.open(child_dashboard_url(backend_url))

    def _gui_loop():
        try:
            import tkinter as tk

            root = tk.Tk()
            root.title("Góc Của Con")
            root.overrideredirect(True) # Bỏ viền cửa sổ chuẩn để làm widget thanh mảnh
            root.attributes("-topmost", True)
            root.configure(bg="#0f172a")

            # Đặt tọa độ ở góc dưới bên phải (trên thanh Taskbar Windows)
            screen_w = root.winfo_screenwidth()
            screen_h = root.winfo_screenheight()
            win_w = 230
            win_h = 38
            pos_x = screen_w - win_w - 20
            pos_y = screen_h - win_h - 55
            root.geometry(f"{win_w}x{win_h}+{pos_x}+{pos_y}")

            # Khung widget bo viền
            frame = tk.Frame(root, bg="#1e293b", bd=1, relief="solid", padx=8, pady=4)
            frame.pack(fill="both", expand=True)

            status_var = tk.StringVar(value="🛡️ Đang tải thời gian...")
            label = tk.Label(
                frame, 
                textvariable=status_var, 
                font=("Segoe UI" if sys.platform == "win32" else "Arial", 9, "bold"), 
                fg="#38bdf8", 
                bg="#1e293b",
                cursor="hand2"
            )
            label.pack(side="left", padx=2)

            # Nút thu gọn / mở nhanh
            btn_open = tk.Button(
                frame,
                text="Mở ↗",
                font=("Arial", 8, "bold"),
                bg="#2563eb",
                fg="white",
                bd=0,
                padx=6,
                pady=2,
                cursor="hand2",
                command=open_child_dashboard
            )
            btn_open.pack(side="right", padx=2)

            # Click vào nhãn cũng mở web
            label.bind("<Button-1>", lambda e: open_child_dashboard())

            # Menu chuột phải
            menu = tk.Menu(root, tearoff=0, bg="#1e293b", fg="white", font=("Arial", 9))
            menu.add_command(label="🌐 Mở Góc Của Con", command=open_child_dashboard)
            menu.add_separator()
            menu.add_command(label="Ẩn tiện ích", command=root.withdraw)

            def _show_menu(event):
                try:
                    menu.tk_popup(event.x_root, event.y_root)
                finally:
                    menu.grab_release()

            frame.bind("<Button-3>", _show_menu)
            label.bind("<Button-3>", _show_menu)

            # Vòng lặp cập nhật thời gian còn lại từ Backend mỗi 15s
            def _update_stats():
                try:
                    req = urllib.request.Request(f"{backend_url}/usage-stats/", headers=device_headers())
                    with urllib.request.urlopen(req, timeout=2) as resp:
                        data = json.loads(resp.read().decode("utf-8"))
                        rem_sec = data.get("remaining_seconds", 0)
                        rem_min = rem_sec // 60
                        if rem_sec <= 0:
                            status_var.set("⏰ Hết giờ!")
                            label.configure(fg="#f43f5e")
                        elif rem_min < 15:
                            status_var.set(f"🟡 Còn {rem_min} phút")
                            label.configure(fg="#fbbf24")
                        else:
                            hours = rem_min // 60
                            mins = rem_min % 60
                            time_str = f"{hours}h{mins}p" if hours > 0 else f"{mins}p"
                            status_var.set(f"🛡️ Còn {time_str}")
                            label.configure(fg="#38bdf8")
                except Exception:
                    pass
                root.after(15000, _update_stats)

            root.after(1000, _update_stats)
            _watch_app_notices(root, tk)
            root.mainloop()
        except Exception as e:
            print(f"⚠️ [TRAY COMPANION] Không thể khởi chạy tiện ích khay hệ thống: {e}")

    thread = threading.Thread(target=_gui_loop, daemon=True, name="Tray-Companion-Thread")
    thread.start()
    return thread

def stop_tray_companion():
    """Đóng tiện ích khay hệ thống khi tắt Agent."""
    global _app_notice
    with _app_notice_lock:
        _tray_stopped.set()
        _app_notice = None

if __name__ == "__main__":
    start_tray_companion("http://127.0.0.1:8008")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass

