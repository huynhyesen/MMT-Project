import asyncio
import os
import sys
import threading
from pathlib import Path
from types import SimpleNamespace

import pytest

from agent.anti_tamper import linux_runtime, systemd_service, windows_service


def test_linux_runtime_rejects_group_writable_files(monkeypatch, tmp_path):
    entry = tmp_path / "agent_main.py"
    entry.write_text("", encoding="utf-8")
    monkeypatch.setattr(Path, "lstat", lambda self: SimpleNamespace(st_uid=0, st_mode=0o100664))
    with pytest.raises(PermissionError, match="agent_main.py"):
        linux_runtime.reject_misowned(entry)


def test_systemd_mounts_hosts_and_config_directory_writable():
    unit = systemd_service.generate_service_file("/opt/Child Agent", "/usr/bin/python3", "/etc/alternate hosts")
    assert 'ReadWritePaths="/etc/alternate hosts" "/opt/Child Agent/agent"' in unit
    assert 'Environment="HOSTS_PATH=/etc/alternate hosts"' in unit
    assert 'ExecStart=:"/usr/bin/python3" -u -E -s "/opt/Child Agent/agent/agent_main.py"' in unit


def test_windows_installer_targets_the_dispatcher_and_checks_start():
    root = r"C:\Program Files\Kid's Agent"
    script = windows_service.generate_windows_install_script(root, root + r"\.venv\Scripts\python.exe")
    assert r"Program Files\Kid''s Agent\agent\anti_tamper\windows_service.py" in script
    assert "--service ' + $ServiceName" in script
    assert "WaitForStatus('Running'" in script
    assert "$ErrorActionPreference = 'Stop'" in script


def test_windows_dispatcher_runs_agent_and_waits_for_cleanup_on_stop(monkeypatch):
    events = []
    ready = threading.Event()
    service_window = SimpleNamespace(SERVICE_STOP_PENDING=3)

    class ServiceFramework:
        def __init__(self, args):
            self.name = args[0]

        def ReportServiceStatus(self, status, **options):
            events.append(status)

    def dispatch():
        service = manager.service([windows_service.LEGACY_SERVICE_NAME])

        def request_stop():
            if ready.wait(2):
                service.SvcStop()

        stop_thread = threading.Thread(target=request_stop)
        stop_thread.start()
        try:
            service.SvcDoRun()
        finally:
            stop_thread.join(2)

    async def agent_main():
        events.append("started")
        ready.set()
        try:
            await asyncio.sleep(5)
        finally:
            events.append("cleaned")

    manager = SimpleNamespace(
        Initialize=lambda: events.append("initialized"),
        PrepareToHostSingle=lambda service: setattr(manager, "service", service),
        StartServiceCtrlDispatcher=dispatch,
    )
    monkeypatch.setitem(sys.modules, "servicemanager", manager)
    monkeypatch.setitem(sys.modules, "win32service", service_window)
    monkeypatch.setitem(sys.modules, "win32serviceutil", SimpleNamespace(ServiceFramework=ServiceFramework))
    monkeypatch.setitem(sys.modules, "agent_main", SimpleNamespace(main=agent_main))
    monkeypatch.setitem(sys.modules, "cloud_sync", SimpleNamespace(load_agent_config=lambda: {"device_credential": "paired"}))
    monkeypatch.setattr(os, "chdir", lambda path: None)
    monkeypatch.setattr(sys, "path", sys.path.copy())

    windows_service.run_service(windows_service.LEGACY_SERVICE_NAME)

    assert manager.service._svc_name_ == windows_service.LEGACY_SERVICE_NAME
    assert events == ["initialized", "started", service_window.SERVICE_STOP_PENDING, "cleaned"]
