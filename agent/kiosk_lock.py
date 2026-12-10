import json
import os
import sys
import threading
import urllib.request

from cloud_sync import device_headers
from lock_state import LockNotice


_state_lock = threading.Lock()
_desired_lock = None
_kiosk_thread = None


def show_kiosk_lock(notice: LockNotice, backend_url: str):
    """Show or update the kiosk without interrupting an active lock."""
    if sys.platform != "win32" and not os.environ.get("DISPLAY") and not os.environ.get("WAYLAND_DISPLAY"):
        print(f"🔒 [KIOSK LOCK] {notice.reason}")
        return

    global _desired_lock, _kiosk_thread
    with _state_lock:
        _desired_lock = (notice, backend_url.rstrip("/"))
        if _kiosk_thread is None:
            _kiosk_thread = threading.Thread(target=_run_gui, daemon=True, name="Kiosk-Lock-Thread")
            _kiosk_thread.start()


def hide_kiosk_lock():
    """Close the kiosk from its GUI thread when no lock reason remains."""
    global _desired_lock
    with _state_lock:
        _desired_lock = None


def _run_gui():
    global _kiosk_thread
    try:
        import tkinter as tk
        from tkinter import messagebox, simpledialog

        root = tk.Tk()
        root.withdraw()
        root.title("Giới hạn sử dụng máy tính")
        root.configure(bg="#0f172a")
        try:
            root.attributes("-fullscreen", True)
            root.attributes("-topmost", True)
        except tk.TclError:
            pass
        root.protocol("WM_DELETE_WINDOW", lambda: None)

        card = tk.Frame(root, bg="#1e293b", padx=40, pady=40, relief="ridge", bd=2)
        card.place(relx=0.5, rely=0.5, anchor="center")
        icon_label = tk.Label(card, font=("Arial", 60), bg="#1e293b")
        icon_label.pack(pady=(0, 10))
        title_label = tk.Label(card, font=("Arial", 20, "bold"), fg="#f8fafc", bg="#1e293b")
        title_label.pack(pady=(0, 8))
        description = tk.Label(card, font=("Arial", 12), fg="#94a3b8", bg="#1e293b", justify="center")
        description.pack(pady=(0, 25))
        status_var = tk.StringVar(value="")
        tk.Label(
            card, textvariable=status_var, font=("Arial", 11, "bold"), fg="#38bdf8", bg="#1e293b",
        ).pack(pady=(0, 15))

        presented_lock = None

        def request_time():
            reason = simpledialog.askstring(
                "Xin Cha Mẹ Thêm Giờ", "Nhập lý do xin thêm giờ:", parent=root,
            )
            if not reason or not presented_lock or presented_lock[0].kind != "daily":
                return

            _, backend_url = presented_lock
            payload = json.dumps({
                "request_type": "TIME_EXTENSION",
                "target_detail": "Xin thêm 15 phút học tập",
                "reason_from_child": reason,
                "category": "Học tập",
                "requested_minutes": 15,
            }).encode("utf-8")
            request = urllib.request.Request(
                f"{backend_url}/requests/",
                data=payload,
                headers={"Content-Type": "application/json", **device_headers()},
                method="POST",
            )
            try:
                with urllib.request.urlopen(request, timeout=3):
                    status_var.set("✅ Đã gửi yêu cầu tới Cha Mẹ! Vui lòng đợi Cha Mẹ duyệt.")
            except (OSError, ValueError) as error:
                messagebox.showerror("Lỗi gửi yêu cầu", f"Không thể gửi tới Cha Mẹ: {error}", parent=root)

        request_button = tk.Button(
            card, text="🚀 Xin Cha Mẹ Thêm 15 Phút", font=("Arial", 11, "bold"),
            bg="#2563eb", fg="white", padx=15, pady=8, bd=0, cursor="hand2", command=request_time,
        )
        headings = {
            "curfew": ("🌙", "ĐÃ ĐẾN GIỜ GIỚI NGHIÊM"),
            "daily": ("⏰", "ĐÃ HẾT THỜI GIAN DÙNG MÁY HÔM NAY"),
            "manual": ("🔒", "PHỤ HUYNH ĐÃ TẠM KHÓA MÁY"),
        }

        def refresh():
            global _kiosk_thread
            nonlocal presented_lock
            with _state_lock:
                desired = _desired_lock
                if desired is None:
                    _kiosk_thread = None
            if desired is None:
                root.destroy()
                return
            if desired != presented_lock:
                notice, _ = desired
                icon, title = headings[notice.kind]
                icon_label.configure(text=icon)
                title_label.configure(text=title)
                description.configure(text=notice.reason)
                status_var.set("")
                if notice.kind == "daily":
                    request_button.pack(pady=10)
                else:
                    request_button.pack_forget()
                presented_lock = desired
                root.deiconify()
            root.after(100, refresh)

        root.after_idle(refresh)
        root.mainloop()
    except Exception as error:
        print(f"⚠️ [KIOSK LOCK] Lỗi khởi chạy giao diện Kiosk: {error}")
    finally:
        with _state_lock:
            if _kiosk_thread is threading.current_thread():
                _kiosk_thread = None
