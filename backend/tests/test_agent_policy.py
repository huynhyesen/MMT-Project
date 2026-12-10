from agent import blocker
from agent.lock_state import MachineLockState
from agent.web_policy import ADULT_BLOCK_DOMAINS, DEFAULT_BLOCKED_HOSTS, blocked_hosts_for_agent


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


def test_hosts_sync_and_cleanup_preserve_manual_entries(tmp_path, monkeypatch):
    hosts_file = tmp_path / "hosts"
    original = (
        b"127.0.0.1 localhost\r\n"
        b"0.0.0.0 youtube.com # regra manual \xff\r\n"
        b"::1 www.youtube.com\r\n"
        b"192.168.1.20 local.example # MMT_BLOCK is a comment here\r\n"
    )
    hosts_file.write_bytes(
        original + b"127.0.0.1 stale.example # MMT_BLOCK\r\n"
        b"127.0.0.1 example.org # MMT_BLOCK\r\n"
    )
    monkeypatch.setattr(blocker, "HOSTS_PATH", hosts_file)

    assert blocker.sync_blocked_websites(["youtube.com", "example.org"])
    applied = hosts_file.read_bytes()
    assert applied.startswith(original)
    assert b"stale.example" not in applied
    assert b"127.0.0.1 example.org # AGENT_BLOCK\r\n" in applied
    assert b"127.0.0.1 example.org # MMT_BLOCK" not in applied
    assert b"::1 youtube.com # AGENT_BLOCK\r\n" in applied
    assert b"::1 www.youtube.com # AGENT_BLOCK" not in applied
    assert blocker.sync_blocked_websites(["example.org"])
    assert hosts_file.read_bytes().startswith(original)
    assert b"youtube.com # AGENT_BLOCK" not in hosts_file.read_bytes()
    assert blocker.unblock_all_websites()
    assert hosts_file.read_bytes() == original


def test_empty_server_policy_removes_default_hosts_but_preserves_the_adult_filter():
    assert blocked_hosts_for_agent([]) == ADULT_BLOCK_DOMAINS
    assert DEFAULT_BLOCKED_HOSTS.isdisjoint(blocked_hosts_for_agent([]))
    assert "youtube.com" in blocked_hosts_for_agent([
        {"rule_type": "WEBSITE", "target_value": "youtube.com", "action": "ASK"},
    ])
