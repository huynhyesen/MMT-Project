import platform
import os

def extract_domain(target: str) -> str:
    """Trích xuất tên miền sạch từ chuỗi URL bất kỳ."""
    if not target:
        return ""
    t = target.split("[")[0].strip().lower()
    if "://" in t:
        t = t.split("://")[1]
    t = t.split("/")[0].split("?")[0].split(":")[0]
    if t.startswith("www."):
        t = t[4:]
    return t

def enforce_block_policy(target_name: str, reason: str, author: str):
    """
    Thực thi NT4 & NT6: Kiểm tra whitelist và hiển thị thông báo an toàn.
    """
    whitelist = ["111.vn", "schoolportal.edu.vn", "emergency", "khanacademy.org", "wikipedia.org", "duolingo.com"]
    if any(item in target_name.lower() for item in whitelist):
        return True

    print("\n" + "="*50)
    print(f"[THÔNG BÁO TỪ HỆ THỐNG AN TOÀN - NT4]")
    print(f"• Mục bị chặn: {target_name}")
    print(f"• Lý do: {reason}")
    print("="*50 + "\n")
    return False

PROTECTED_PROCESSES = {
    "system", "registry", "idle", "smss", "csrss", "wininit", "winlogon", "logonui",
    "services", "lsass", "svchost", "bash", "sh", "uvicorn", "systemd",
    "xorg", "gnome-shell", "agent_main",
}
APP_ALIASES = {
    "roblox": {"robloxplayerbeta", "robloxplayerlauncher"},
    "word": {"winword"},
    "powerpoint": {"powerpnt"},
}
DEFAULT_BLOCKED_APPS = {"discord", "youtube", "facebook", "tiktok", "roblox"}


def process_key(name):
    return name.strip().lower().removesuffix(".exe")


def matches_app_rule(process, rule):
    name, target = process_key(process), process_key(rule)
    return bool(name and target) and (name == target or name in APP_ALIASES.get(target, ()))


def app_restriction(process, allowed, blocked, default_blocks, quotas):
    if any(matches_app_rule(process, rule) for rule in blocked):
        return "BLOCKED_APP", "Ứng dụng nằm trong danh sách chặn."
    direct = next((rule for rule in allowed if process_key(process) == process_key(rule)), None)
    if direct:
        quota = quotas.get(direct)
    else:
        quota = next((quota for rule, quota in quotas.items() if matches_app_rule(process, rule)), None)
    if quota and quota[0] >= quota[1]:
        return "APP_LIMIT_REACHED", "Ứng dụng đã hết thời gian sử dụng hôm nay."
    if not any(matches_app_rule(process, rule) for rule in allowed) and any(
        matches_app_rule(process, rule) for rule in default_blocks
    ):
        return "BLOCKED_APP", "Ứng dụng nằm trong danh sách chặn."
    return None


def kill_blocked_process(process_target: str):
    """Close instances of the selected executable by exact name."""
    import psutil

    target = process_key(process_target)
    if not target or target in PROTECTED_PROCESSES or target.startswith("python"):
        return False

    killed = False
    for proc in psutil.process_iter(["pid", "name"]):
        if proc.info["pid"] == os.getpid() or process_key(proc.info["name"] or "") != target:
            continue
        try:
            proc.terminate()
            try:
                proc.wait(timeout=1)
            except psutil.TimeoutExpired:
                proc.kill()
            killed = True
        except (psutil.NoSuchProcess, psutil.AccessDenied):
            continue
    return killed


def lock_system():
    """
    Khóa màn hình máy tính khi nhận lệnh khẩn cấp hoặc giờ giới nghiêm.
    """
    try:
        if platform.system() == "Windows":
            import ctypes
            ctypes.windll.user32.LockWorkStation()
            print("🔒 [BLOCKER] Đã khóa màn hình Windows.")
        elif platform.system() == "Linux":
            os.system("loginctl lock-session 2>/dev/null || xdg-screensaver lock 2>/dev/null")
            print("🔒 [BLOCKER] Đã gọi lệnh khóa màn hình Linux.")
    except Exception as e:
        print(f"⚠️ [BLOCKER] Không thể khóa hệ thống: {e}")
