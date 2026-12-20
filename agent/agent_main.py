import asyncio
from websockets.asyncio.client import connect
import json
import time
import sys
import os
import atexit
import signal
import urllib.request
from urllib.parse import urlsplit

# Nạp các module thành phần cốt lõi của Agent
from usage_queue import UsageQueue
from monitor import (
    elapsed_foreground_seconds, get_foreground_app, running_app_names, sample_clock, tracked_app,
)
from blocker import (
    kill_blocked_process,
    lock_system, extract_domain, matches_app_rule, app_restriction, process_key, DEFAULT_BLOCKED_APPS,
)
from hwid import get_device_hwid, get_machine_info
from cloud_sync import (
    device_headers, fetch_parent_config, load_agent_config, pair_with_backend, persist_backend_url, save_agent_config,
)
from lan_discovery import discover_parent_server
from anti_tamper.supervisor import AntiTamperSupervisor
from kiosk_lock import show_kiosk_lock, hide_kiosk_lock
from lock_state import MachineLockState
from tray_companion import (
    set_app_notices_suppressed, show_app_block_notice, start_tray_companion, stop_tray_companion,
)

_cleaned_up = False

def cleanup_agent():
    """
    Dọn dẹp hệ thống khi tắt ứng dụng trên máy con:
    - Đóng màn hình Kiosk khóa nếu đang hiển thị
    - Đóng tiện ích khay hệ thống (System Tray companion)
    """
    global _cleaned_up
    if _cleaned_up:
        return
    _cleaned_up = True
    print("\n🧹 [DỌN DẸP] Đang tắt ứng dụng và dọn dẹp hệ thống máy con...")
    try:
        hide_kiosk_lock()
    except Exception:
        pass

    try:
        stop_tray_companion()
    except Exception:
        pass
    print("✅ [DỌN DẸP] Đã hoàn tất dọn dẹp Agent.")

def _sig_handler(signum, frame):
    cleanup_agent()
    sys.exit(0)

try:
    signal.signal(signal.SIGINT, _sig_handler)
    signal.signal(signal.SIGTERM, _sig_handler)
except Exception:
    pass

# Đăng ký bắt sự kiện đóng cửa sổ Console trên Windows
if sys.platform == "win32":
    try:
        import ctypes
        kernel32 = ctypes.windll.kernel32
        HandlerRoutine = ctypes.WINFUNCTYPE(ctypes.c_bool, ctypes.c_uint)
        def _console_ctrl_handler(ctrl_type):
            cleanup_agent()
            return False
        _global_handler_ref = HandlerRoutine(_console_ctrl_handler)
        kernel32.SetConsoleCtrlHandler(_global_handler_ref, True)
    except Exception:
        pass

DEVICE_HWID = get_device_hwid()
DEVICE_CONFIG = load_agent_config()

def resolve_backend_url():
    # 1. Nhận từ cờ dòng lệnh --server
    if "--server" in sys.argv:
        idx = sys.argv.index("--server")
        if idx + 1 < len(sys.argv) and not sys.argv[idx + 1].startswith("--"):
            url = sys.argv[idx + 1].strip().rstrip("/")
            if "://" not in url:
                url = "http://" + url
            try:
                endpoint = urlsplit(url)
                if (
                    endpoint.scheme in {"http", "https"} and endpoint.hostname
                    and endpoint.username is None and endpoint.password is None
                    and not endpoint.path and not endpoint.query and not endpoint.fragment
                    and not any(character.isspace() for character in url)
                ):
                    endpoint.port  # Reject invalid or out-of-range ports.
                    return url
            except ValueError:
                pass
        raise SystemExit("Địa chỉ --server không hợp lệ. Dùng dạng http://192.168.1.10:8008.")

    # 2. Đọc từ cấu hình đã lưu sau khi ghép nối thành công (nếu là IP mạng ngoài hoặc LAN)
    cfg_url = DEVICE_CONFIG.get("backend_url")
    if cfg_url and (DEVICE_CONFIG.get("device_credential") or (
        "127.0.0.1" not in cfg_url and "localhost" not in cfg_url
    )):
        return cfg_url.rstrip("/")

    # 3. Quét cổng cục bộ 127.0.0.1 (khi test trên cùng 1 máy tính)
    for p in [8008, 8000, 8001, 8080]:
        try:
            req = urllib.request.Request(f"http://127.0.0.1:{p}/", headers={"Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=0.5) as resp:
                if resp.status == 200:
                    return f"http://127.0.0.1:{p}"
        except Exception:
            pass

    # 4. Tự động nhận diện Trạm Cha Mẹ qua UDP Wi-Fi Broadcast (Zero-Configuration)
    discovered = discover_parent_server(timeout=1.5)
    if discovered:
        print(f"📡 [LAN DISCOVERY] Tự động tìm thấy Trạm Cha Mẹ trong mạng Wi-Fi: {discovered}")
        return discovered

    return cfg_url or "http://127.0.0.1:8008"

def get_ws_url(http_url: str):
    ws_base = http_url.replace("http://", "ws://").replace("https://", "wss://")
    return f"{ws_base}/ws/relay/{DEVICE_HWID}"

BACKEND_HTTP = resolve_backend_url()
atexit.register(cleanup_agent)

BLOCKED_APPS = set()
APP_QUOTAS = {}
pending_usage = UsageQueue()
last_policy_sync = float("-inf")

# Danh sách ứng dụng được phụ huynh cho phép
ALLOWED_TARGETS = set()

def sync_allowed_rules(*, reset_usage=False):
    """Apply application rules and keep the current policy if the server is offline."""
    global ALLOWED_TARGETS, BLOCKED_APPS, APP_QUOTAS, last_policy_sync
    last_policy_sync = time.monotonic()
    pending_usage.flush(send_telemetry, limit=2)
    try:
        req = urllib.request.Request(f"{BACKEND_HTTP}/rules/", headers=device_headers(DEVICE_CONFIG))
        with urllib.request.urlopen(req, timeout=2) as response:
            rules = json.load(response)
    except (OSError, ValueError):
        return False
    if not isinstance(rules, list):
        return False

    allowed_targets = set()
    blocked_apps = set()
    quotas = {}
    for rule in rules:
        if rule["rule_type"] != "APP":
            continue
        if target := extract_domain(rule["target_value"]):
            if rule["action"] == "ALLOW":
                allowed_targets.add(target)
                limit = rule.get("time_limit_minutes", 0) or 0
                if limit:
                    used = rule.get("used_seconds", 0)
                    if not reset_usage and pending_usage and target in APP_QUOTAS:
                        used = max(used, APP_QUOTAS[target][0])
                    quotas[target] = (used, limit * 60)
            elif rule["action"] == "BLOCK":
                blocked_apps.add(target)

    ALLOWED_TARGETS = allowed_targets
    BLOCKED_APPS = blocked_apps
    APP_QUOTAS = quotas
    return True


def send_telemetry(sample):
    request = urllib.request.Request(
        f"{BACKEND_HTTP}/telemetry/",
        data=json.dumps(sample).encode("utf-8"),
        headers={"Content-Type": "application/json", **device_headers(DEVICE_CONFIG)},
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=1):
            return True
    except urllib.error.HTTPError as error:
        return error.code in {400, 422}
    except OSError:
        return False

async def monitor_apps_task(locks):
    """Áp dụng quy tắc ứng dụng và ghi thời gian sử dụng ở tiền cảnh."""
    poll_interval = 2
    previous_app = None
    previous_sample = sample_clock()
    remainder = 0.0
    next_enforcement = 0
    previous_blocks = set()
    while True:
        foreground_name = get_foreground_app()
        foreground_target = process_key(foreground_name or "")
        foreground_app = None if locks.is_locked else tracked_app(foreground_name)
        now = sample_clock()
        elapsed = elapsed_foreground_seconds(previous_app, foreground_app, now - previous_sample, poll_interval)
        measured = remainder + elapsed if elapsed else 0
        seconds = int(measured)
        remainder = measured - seconds
        if seconds:
            pending_usage.add(previous_app, seconds)
            for target, (used, limit) in APP_QUOTAS.items():
                if matches_app_rule(previous_app, target):
                    APP_QUOTAS[target] = (used + seconds, limit)
        previous_app, previous_sample = foreground_app, now

        if time.monotonic() - last_policy_sync >= 30:
            sync_allowed_rules()
        else:
            pending_usage.flush(send_telemetry, limit=2)

        if now < next_enforcement:
            await asyncio.sleep(max(0, now + poll_interval - sample_clock()))
            continue
        next_enforcement = now + 5

        blocked_now = set()
        notice_shown = False
        for app_name in running_app_names():
            restriction = app_restriction(app_name, ALLOWED_TARGETS, BLOCKED_APPS, DEFAULT_BLOCKED_APPS, APP_QUOTAS)
            if not restriction or not kill_blocked_process(app_name):
                continue
            if app_name == previous_app:
                previous_app = None
            category, reason = restriction
            target = process_key(app_name)
            blocked_now.add(target)
            should_show_notice = target == foreground_target if foreground_target else target not in previous_blocks
            if should_show_notice and not notice_shown:
                show_app_block_notice(app_name, reason)
                notice_shown = True
            print(f"[AGENT] Đã đóng {app_name}. {reason}")

            try:
                alert_payload = json.dumps({
                    "target_value": app_name, "reason": reason, "category": category, "is_web": False,
                }).encode("utf-8")
                req = urllib.request.Request(
                    f"{BACKEND_HTTP}/alerts/",
                    data=alert_payload,
                    headers={"Content-Type": "application/json", **device_headers(DEVICE_CONFIG)},
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=1):
                    pass
            except (OSError, ValueError):
                pass

        previous_blocks = blocked_now
        await asyncio.sleep(max(0, now + poll_interval - sample_clock()))

def apply_manual_lock(locks, locked):
    if DEVICE_CONFIG.get("manual_locked", False) != locked:
        try:
            save_agent_config({**DEVICE_CONFIG, "manual_locked": locked})
            DEVICE_CONFIG["manual_locked"] = locked
        except OSError as error:
            print(f"⚠️ [AGENT] Không lưu được trạng thái khóa máy: {error}")
    locks.set_manual(locked)


async def listen_to_server(locks, usage_changed):
    """Tác vụ kết nối WebSocket / Cloud Relay (Hỗ trợ cả LAN và WAN)."""
    while True:
        try:
            active_uri = get_ws_url(BACKEND_HTTP)
            async with connect(active_uri, additional_headers=device_headers(DEVICE_CONFIG)) as websocket:
                manual_lock_revision = -1
                if "--server" in sys.argv:
                    persist_backend_url(DEVICE_CONFIG, BACKEND_HTTP)
                print(f"✅ [CLOUD RELAY] Đã kết nối kênh từ xa ({active_uri}) cho thiết bị: {DEVICE_HWID}")
                await websocket.send(json.dumps({
                    "type": "AGENT_ONLINE",
                    "device_hwid": DEVICE_HWID,
                    "machine_info": get_machine_info()
                }))
                
                # Đồng bộ cấu hình quy tắc ban đầu từ Phụ huynh
                sync_allowed_rules()
                usage_changed.set()

                while True:
                    response = await websocket.recv()
                    print(f"🔔 [LỆNH TỪ SERVER]: {response}")
                    
                    try:
                        data = json.loads(response)
                        msg_type = data.get("type", "") if isinstance(data, dict) else ""
                    except (ValueError, TypeError):
                        continue
                    if not isinstance(msg_type, str):
                        continue

                    if msg_type in {"MACHINE_LOCK_STATE", "LOCK_MACHINE", "UNLOCK_MACHINE"}:
                        locked = data.get("locked") if msg_type == "MACHINE_LOCK_STATE" else msg_type == "LOCK_MACHINE"
                        revision = data.get("manual_lock_revision", manual_lock_revision + 1)
                        if isinstance(locked, bool) and isinstance(revision, int) and revision > manual_lock_revision:
                            manual_lock_revision = revision
                            apply_manual_lock(locks, locked)
                    elif msg_type == "CURFEW_UPDATED":
                        usage_changed.set()
                    elif msg_type == "REQUEST_DECIDED":
                        decision = data.get("data")
                        if isinstance(decision, dict) and decision.get("status") == "APPROVED":
                            if decision.get("request_type") == "TIME_EXTENSION":
                                usage_changed.set()
                            sync_allowed_rules()
                    elif msg_type in {
                        "RULES_RESET", "FULL_RESET", "RULES_UPDATED", "LIMIT_UPDATED",
                        "ONBOARDING_UPDATED", "DAILY_RESET_TRIGGERED", "DAILY_RESET", "USAGE_RESET",
                    }:
                        print(f"🔄 [AGENT] Nhận tín hiệu cập nhật từ máy chủ ({msg_type})")
                        usage_changed.set()
                        sync_allowed_rules(reset_usage=msg_type in {
                            "USAGE_RESET", "FULL_RESET", "DAILY_RESET_TRIGGERED", "DAILY_RESET",
                        })
        except Exception as e:
            print(f"⚠️ Mất kết nối tới Server. Thử lại sau 5 giây... ({e})")
            await asyncio.sleep(5)

async def check_bedtime_task(locks, usage_changed):
    """Tác vụ kiểm tra định kỳ khung giờ giới nghiêm (Bedtime Mode) & Hạn mức giờ sử dụng."""
    while True:
        try:
            req = urllib.request.Request(f"{BACKEND_HTTP}/usage-stats/", headers=device_headers(DEVICE_CONFIG))
            with urllib.request.urlopen(req, timeout=3) as resp:
                locks.update_usage(json.load(resp))
        except (OSError, ValueError, TypeError, KeyError):
            pass
        try:
            await asyncio.wait_for(usage_changed.wait(), timeout=15)
        except TimeoutError:
            pass
        usage_changed.clear()

async def main():
    try:
        global DEVICE_CONFIG
        DEVICE_CONFIG = load_agent_config()
        print(f"🚀 [AGENT] Trợ lý an toàn máy tính đã khởi động (HWID: {DEVICE_HWID})")
        
        if not DEVICE_CONFIG.get("device_credential"):
            print("Hãy tạo mã ghép nối trong hồ sơ trẻ và dùng --pair-code để đăng ký máy.")
            return

        def show_lock(notice):
            set_app_notices_suppressed(True)
            show_kiosk_lock(notice, BACKEND_HTTP)

        def hide_lock():
            hide_kiosk_lock()
            set_app_notices_suppressed(False)

        locks = MachineLockState(show_lock, hide_lock, lock_system)
        locks.set_manual(DEVICE_CONFIG.get("manual_locked") is True)
        start_tray_companion(BACKEND_HTTP)
        p_cfg = fetch_parent_config(DEVICE_HWID, BACKEND_HTTP)
        if p_cfg:
            print(f"📥 [ĐỒNG BỘ]: Hạn mức: {p_cfg.get('daily_limit_minutes')}p | Giới nghiêm: {p_cfg.get('bedtime')}")

        sync_allowed_rules()
        usage_changed = asyncio.Event()
        await asyncio.gather(
            monitor_apps_task(locks),
            listen_to_server(locks, usage_changed),
            check_bedtime_task(locks, usage_changed)
        )
    finally:
        cleanup_agent()

if __name__ == "__main__":
    # Xử lý các cờ dòng lệnh
    if "--pair-code" in sys.argv:
        idx = sys.argv.index("--pair-code")
        if idx + 1 < len(sys.argv):
            p_code = sys.argv[idx + 1]
            if not pair_with_backend(p_code, BACKEND_HTTP):
                sys.exit(1)
    
    try:
        if "--supervisor" in sys.argv:
            # Khởi chạy dưới cơ chế chống tắt kép Anti-Tamper
            supervisor = AntiTamperSupervisor(target_script=os.path.abspath(__file__), backend_url=BACKEND_HTTP)
            supervisor.run_forever()
        else:
            asyncio.run(main())
    except (KeyboardInterrupt, SystemExit):
        pass
    finally:
        cleanup_agent()
