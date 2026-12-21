import atexit
import asyncio
import json
import runpy
import signal
import sys
import urllib.request
from importlib import import_module
from io import StringIO
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import Mock

from agent.lock_state import MachineLockState


def usage_snapshot(remaining_seconds, *, curfew=False):
    return {
        "is_bedtime": curfew,
        "bedtime_hour": "13:00",
        "wakeup_hour": "15:00",
        "remaining_seconds": remaining_seconds,
        "daily_limit_minutes": 90,
    }


def test_curfew_ending_does_not_clear_an_expired_daily_limit():
    actions = []
    locks = MachineLockState(
        lambda notice: actions.append(notice.kind),
        lambda: actions.append("hide"),
        lambda: actions.append("lock_system"),
    )
    locks.update_usage(usage_snapshot(0))
    locks.update_usage(usage_snapshot(0, curfew=True))
    locks.update_usage(usage_snapshot(0))
    assert actions == ["daily", "curfew", "lock_system", "daily"]

    locks.update_usage(usage_snapshot(60))
    assert actions[-1] == "hide"


def test_manual_unlock_and_usage_approval_change_only_their_own_locks():
    actions = []
    locks = MachineLockState(
        lambda notice: actions.append(notice.kind),
        lambda: actions.append("hide"),
        lambda: actions.append("lock_system"),
    )
    locks.set_manual(True)
    locks.update_usage(usage_snapshot(0))
    locks.update_usage(usage_snapshot(60))
    assert actions == ["manual", "lock_system"]

    locks.update_usage(usage_snapshot(0, curfew=True))
    locks.set_manual(False)
    assert actions == ["manual", "lock_system", "curfew", "lock_system"]
    locks.update_usage(usage_snapshot(0))
    assert actions[-1] == "daily"
    assert "hide" not in actions


def test_blocked_app_notice_is_dismissible_and_is_hidden_by_a_machine_lock(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "agent"))
    tray = import_module("tray_companion")
    monkeypatch.setattr(tray, "_tray_stopped", Event())
    monkeypatch.setattr(tray, "_app_notice", None)
    monkeypatch.setattr(tray, "_app_notices_suppressed", False)

    scheduled = []
    root = Mock()
    root.after_idle.side_effect = scheduled.append
    root.after.side_effect = lambda delay, callback: scheduled.append(callback)
    root.winfo_screenwidth.return_value = 1024
    root.winfo_screenheight.return_value = 768
    popup = Mock()
    popup.winfo_reqwidth.return_value = 320
    popup.winfo_reqheight.return_value = 160
    app_label, reason_label = Mock(), Mock()
    tk = SimpleNamespace(Toplevel=Mock(return_value=popup), Label=Mock(side_effect=[app_label, reason_label]), Button=Mock())

    tray._watch_app_notices(root, tk)
    tray.show_app_block_notice("tiktok.exe", "Ứng dụng nằm trong danh sách chặn.")
    scheduled.pop(0)()
    app_label.configure.assert_called_once_with(text="tiktok.exe")
    reason_label.configure.assert_called_once_with(text="Ứng dụng nằm trong danh sách chặn.")
    popup.deiconify.assert_called_once()
    popup.attributes.assert_not_called()
    popup.grab_set.assert_not_called()
    tk.Button.call_args.kwargs["command"]()
    assert tray._app_notice is None

    tray.show_app_block_notice("word.exe", "Đã hết hạn mức.")
    scheduled.pop(0)()
    assert popup.deiconify.call_count == 2
    popup.withdraw.reset_mock()
    tray.set_app_notices_suppressed(True)
    tray.show_app_block_notice("tiktok.exe", "Ứng dụng nằm trong danh sách chặn.")
    scheduled.pop(0)()
    popup.withdraw.assert_called_once()
    assert popup.deiconify.call_count == 2

    tray.stop_tray_companion()
    scheduled.pop(0)()
    root.destroy.assert_called_once()


def test_successful_agent_reconnect_provisions_browser_for_existing_pairing(monkeypatch, tmp_path):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "agent"))
    cloud_sync = import_module("cloud_sync")
    agent_config = tmp_path / "config.local.json"
    browser_config = tmp_path / "backend-config.json"
    monkeypatch.setattr(cloud_sync, "CONFIG_FILE_PATH", agent_config)
    monkeypatch.setattr(cloud_sync, "BROWSER_CONFIG_PATH", browser_config)

    first_origin = "http://192.168.1.10:8008"
    config = {"backend_url": first_origin, "device_credential": "existing-device"}
    cloud_sync.save_agent_config(config)
    cloud_sync.persist_backend_url(config, first_origin)
    assert json.loads(browser_config.read_text(encoding="utf-8")) == {"origin": first_origin}

    next_origin = "https://parent.example.com"
    cloud_sync.persist_backend_url(config, next_origin)
    assert json.loads(browser_config.read_text(encoding="utf-8")) == {"origin": next_origin}
    assert json.loads(agent_config.read_text(encoding="utf-8")) == {
        "backend_url": next_origin, "device_credential": "existing-device",
    }


def test_agent_startup_and_policy_sync_only_apply_app_rules(monkeypatch):
    agent_dir = Path(__file__).resolve().parents[2] / "agent"
    monkeypatch.syspath_prepend(str(agent_dir))
    cloud_sync = import_module("cloud_sync")
    monkeypatch.setattr(cloud_sync, "load_agent_config", lambda: {"device_credential": "test"})
    monkeypatch.setattr(cloud_sync, "fetch_parent_config", lambda *args: None)
    with monkeypatch.context() as startup:
        startup.setattr(sys, "argv", ["agent_main.py", "--server", "http://127.0.0.1:8008"])
        startup.setattr(signal, "signal", lambda *args: None)
        startup.setattr(atexit, "register", lambda callback: callback)
        if sys.platform == "win32":
            import ctypes

            startup.setattr(ctypes.windll.kernel32, "SetConsoleCtrlHandler", lambda *args: True)
        agent_main = runpy.run_path(str(agent_dir / "agent_main.py"))["main"]
    agent = agent_main.__globals__

    policies = iter([
        None,
        [
            {"rule_type": "WEBSITE", "target_value": "example.org", "action": "BLOCK"},
            {"rule_type": "APP", "target_value": "tiktok.exe", "action": "BLOCK"},
            {"rule_type": "APP", "target_value": "word", "action": "ALLOW", "time_limit_minutes": 2},
        ],
    ])

    def read_policy(*args, **kwargs):
        policy = next(policies)
        if policy is None:
            raise OSError("server offline")
        return StringIO(json.dumps(policy))

    async def sync_after_reconnect(_locks):
        assert agent["sync_allowed_rules"]()

    async def idle(*args):
        pass

    monkeypatch.setattr(urllib.request, "urlopen", read_policy)
    monkeypatch.setitem(agent, "start_tray_companion", lambda url: None)
    monkeypatch.setitem(agent, "monitor_apps_task", sync_after_reconnect)
    monkeypatch.setitem(agent, "listen_to_server", idle)
    monkeypatch.setitem(agent, "check_bedtime_task", idle)
    asyncio.run(agent_main())

    assert agent["BLOCKED_APPS"] == {"tiktok.exe"}
    assert agent["ALLOWED_TARGETS"] == {"word"}
    assert agent["APP_QUOTAS"] == {"word": (0, 120)}
