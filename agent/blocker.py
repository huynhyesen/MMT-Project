import platform
import os

# Cấu hình IP chuyển hướng cho cả IPv4 và IPv6
REDIRECT_IP_V4 = "127.0.0.1"
REDIRECT_IP_V6 = "::1"
HOSTS_BLOCK_TAG = "AGENT_BLOCK"
LEGACY_HOSTS_BLOCK_TAG = "MMT_BLOCK"

# Xác định đường dẫn file hosts tùy theo hệ điều hành hoặc biến môi trường tùy chỉnh
HOSTS_PATH = os.environ.get("HOSTS_PATH") or (
    r"C:\Windows\System32\drivers\etc\hosts" if platform.system() == "Windows" else "/etc/hosts"
)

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


def _website_aliases(websites):
    domains = {extract_domain(website) for website in websites}
    return {host for domain in domains if domain for host in (domain, f"www.{domain}")}


def _update_hosts(blocked=(), unblocked=(), *, replace=False):
    """Update only entries explicitly marked as owned by the application."""
    addresses = (REDIRECT_IP_V4, REDIRECT_IP_V6)
    desired = {(address, host) for address in addresses for host in _website_aliases(blocked)}
    removed_hosts = _website_aliases(unblocked)
    try:
        with open(HOSTS_PATH, encoding="utf-8", errors="surrogateescape", newline="") as file:
            lines = file.readlines()

        kept = []
        present = set()
        for line in lines:
            hosts, _, comment = line.partition("#")
            fields = hosts.lower().split()
            tag = comment.strip()
            if (
                len(fields) == 2
                and fields[0] in (*addresses, "0.0.0.0")
                and tag in (HOSTS_BLOCK_TAG, LEGACY_HOSTS_BLOCK_TAG)
            ):
                address, host = fields
                if host in removed_hosts or (replace and (address, host) not in desired):
                    continue
                if tag == LEGACY_HOSTS_BLOCK_TAG and (address, host) in desired:
                    continue
            kept.append(line)
            if fields:
                present.update((fields[0], host) for host in fields[1:])

        missing = desired - present
        if missing:
            newline = "\r\n" if any(line.endswith("\r\n") for line in lines) else "\n"
            if kept and not kept[-1].endswith(("\n", "\r")):
                kept.append(newline)
            kept.extend(f"{address} {host} # {HOSTS_BLOCK_TAG}{newline}" for address, host in sorted(missing))
        if kept != lines:
            with open(HOSTS_PATH, "w", encoding="utf-8", errors="surrogateescape", newline="") as file:
                file.writelines(kept)
        return True
    except OSError as error:
        print(f"⚠️ [HOSTS] Không thể cập nhật {HOSTS_PATH}: {error}")
        return False


def block_websites(website_list):
    """Add application blocks without deleting existing entries."""
    return _update_hosts(blocked=website_list)


def unblock_websites(website_list):
    """Remove application blocks for the specified domains."""
    return _update_hosts(unblocked=website_list)


def sync_blocked_websites(website_list):
    """Replace the application block list with the current policy."""
    return _update_hosts(blocked=website_list, replace=True)


def unblock_all_websites() -> bool:
    """Remove application blocks while preserving user and system entries."""
    return sync_blocked_websites(())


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

if __name__ == "__main__":
    import sys
    if "--unblock-all" in sys.argv or "-u" in sys.argv:
        print("🧹 Đang gỡ bỏ toàn bộ quy tắc chặn trong file hosts...")
        unblock_all_websites()
    else:
        print("Sử dụng: python blocker.py --unblock-all (để gỡ bỏ toàn bộ danh sách chặn)")
