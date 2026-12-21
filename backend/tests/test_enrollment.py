from base64 import b64encode

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
import pytest

from app import database, main, models, security


def basic(credentials):
    return {"Authorization": "Basic " + b64encode(":".join(credentials).encode()).decode()}


def enroll(parent, agent, name, hwid):
    created = parent.post("/children/", json={"name": name, "pin": "2580", "device_name": f"PC {name}"})
    assert created.status_code == 201, created.text
    profile = created.json()
    assert "pin" not in profile
    assert not profile["device"]["is_paired"]
    code = profile["device"]["pairing_code"]
    paired = agent.post("/devices/pair", json={"device_hwid": hwid, "pairing_code": code})
    assert paired.status_code == 200, paired.text
    assert agent.post("/devices/pair", json={"device_hwid": "extra", "pairing_code": code}).status_code == 404
    credential = paired.json()["device_credential"]
    agent.headers["Authorization"] = f"Bearer {credential}"
    return profile, credential


def test_one_device_per_child_and_scoped_access(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as first_agent,
        TestClient(main.app) as second_agent,
        TestClient(main.app) as child_browser,
    ):
        assert parent.post("/children/", json={"name": "Thiếu PIN"}).status_code == 422
        first, credential = enroll(parent, first_agent, "An", "test-an")
        second, _ = enroll(parent, second_agent, "Bình", "test-binh")
        duplicate = parent.post("/devices/create", json={"child_profile_id": first["id"], "device_name": "Extra"})
        assert duplicate.status_code == 409
        assert child_browser.post("/reset/usage").status_code == 401
        assert first_agent.post("/control/lock").status_code == 401
        assert first_agent.get("/devices/test-binh/config").status_code == 404
        assert first_agent.get("/devices/test-an/config").status_code == 200
        assert child_browser.get("/children/").status_code == 401

        device_id, token = credential.split(".")
        enrollment = {"Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}"}
        assert child_browser.get("/children/assigned", headers=enrollment).json()["id"] == first["id"]
        assert child_browser.post("/children/login", headers=enrollment, json={
            "child_id": second["id"], "pin": "2580",
        }).status_code == 403
        assert child_browser.get("/children/active").status_code == 401
        assert child_browser.post("/children/login", headers=enrollment, json={
            "child_id": first["id"], "pin": "2580",
        }).status_code == 200
        assert child_browser.get("/children/active").json()["id"] == first["id"]

        with database.SessionLocal() as db:
            stored = db.get(models.ChildProfile, first["id"]).pin
            assert stored != "2580" and security.verify_pin("2580", stored)

        assert first_agent.post("/telemetry/", json={"app_name": "example.org", "duration_seconds": 60}).status_code == 201
        assert first_agent.get("/usage-stats/").json()["total_seconds"] == 60
        assert second_agent.get("/usage-stats/").json()["total_seconds"] == 0

        request = child_browser.post("/requests/", json={
            "request_type": "TIME_EXTENSION", "target_detail": "", "reason_from_child": "Học bài", "requested_minutes": 15,
        })
        assert request.status_code == 201, request.text
        assert second_agent.get("/requests/").json() == []
        assert parent.patch(f"/requests/{request.json()['id']}", json={"status": "APPROVED"}).status_code == 200
        assert first_agent.get("/usage-stats/").json()["daily_limit_minutes"] == 135
        assert second_agent.get("/usage-stats/").json()["daily_limit_minutes"] == 120

        with pytest.raises(WebSocketDisconnect):
            with child_browser.websocket_connect("/ws/agent/parent_dashboard"):
                pytest.fail("A child must not enter the parent channel")
        with first_agent.websocket_connect("/ws/relay/test-an") as socket:
            assert socket.receive_json()["type"] == "MACHINE_LOCK_STATE"
            socket.send_json({"type": "PING"})
            assert socket.receive_json()["type"] == "PONG"
            replaced = parent.post(f"/children/{first['id']}/pairing")
            assert replaced.status_code == 200
            assert replaced.json()["id"] == device_id
        assert first_agent.get("/usage-stats/").status_code == 401
        assert child_browser.get("/children/active").status_code == 401

        assert parent.delete(f"/children/{first['id']}").status_code == 200
        assert parent.delete(f"/children/{second['id']}").status_code == 200


def test_admin_requires_configuration_and_same_origin(parent_credentials, monkeypatch):
    with TestClient(main.app) as visitor:
        assert visitor.get("/parent/").status_code == 401
        assert visitor.post("/relay/command", json={"target_hwid": "example"}).status_code == 401
        assert visitor.post("/reset/usage", headers={
            **basic(parent_credentials), "Origin": "https://another.example",
        }).status_code == 403
        monkeypatch.delenv("PARENT_PASSWORD")
        assert visitor.get("/parent/").status_code == 503


def test_approved_web_usage_and_adult_blocking(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as browser,
        TestClient(main.app) as extension,
    ):
        child, credential = enroll(parent, agent, "Web test", "test-web")
        device_id, token = credential.split(".")
        enrollment = {"Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}"}
        assert browser.get("/web-tracking/session").status_code == 401
        assert agent.get("/web-tracking/session").status_code == 401
        assert browser.post("/children/login", headers=enrollment, json={
            "child_id": child["id"], "pin": "2580",
        }).status_code == 200

        session = browser.get("/web-tracking/session").json()
        extension.headers["Authorization"] = f"Bearer {session['token']}"
        assert browser.get("/web-tracking/policy").status_code == 401
        assert "lesson.example" not in extension.get("/web-tracking/policy").json()["targets"]

        response = browser.post("/requests/", json={
            "request_type": "PERMISSION_WEB",
            "target_detail": "https://WWW.LESSON.EXAMPLE./chapter?topic=math",
            "reason_from_child": "Học bài",
            "requested_minutes": 15,
        })
        assert response.status_code == 201, response.text
        assert response.json()["target_detail"].startswith("lesson.example ")
        request_id = response.json()["id"]
        assert parent.patch(f"/requests/{request_id}", json={"status": "APPROVED"}).status_code == 200

        policy = extension.get("/web-tracking/policy", headers={"Origin": "chrome-extension://test"})
        assert policy.status_code == 200 and "lesson.example" in policy.json()["targets"]
        assert extension.get("/rules/").status_code == 401
        assert browser.post("/web-tracking/usage", json={
            "host": "lesson.example", "duration_seconds": 17,
        }).status_code == 401
        assert extension.post("/web-tracking/usage", headers={"Origin": "chrome-extension://test"}, json={
            "host": "www.lesson.example", "duration_seconds": 17,
        }).status_code == 201
        rules = agent.get("/rules/").json()
        rule = next(rule for rule in rules if rule["target_value"] == "lesson.example")
        assert rule["used_seconds"] == 17
        assert agent.get("/usage-stats/").json()["total_seconds"] == 17

        unsafe = "https://www.porn.example/placeholder"
        with database.SessionLocal() as db:
            # An allowance carried over from before the website policy must be overridden.
            db.add(models.AppWebRule(
                device_id=device_id, rule_type="WEBSITE", target_value="porn.example", action="ALLOW"
            ))
            db.commit()
        response = browser.post("/check-permission/", json={"target": unsafe, "rule_type": "WEBSITE"})
        assert response.json()["allowed"] is False
        assert "18+" in response.json()["reason"]
        assert browser.post("/requests/", json={
            "request_type": "PERMISSION_WEB", "target_detail": unsafe, "reason_from_child": "Mẫu kiểm thử",
        }).status_code == 422
        assert extension.post("/web-tracking/usage", json={
            "host": "porn.example", "duration_seconds": 10,
        }).status_code == 403
        explicit = parent.post("/rules/", json={
            "rule_type": "WEBSITE", "target_value": "https://blocked.example", "action": "BLOCK",
        })
        assert explicit.status_code == 201
        policy = extension.get("/web-tracking/policy").json()
        assert "blocked.example" in policy["blocked"]
        assert "porn.example" in policy["blocked"]
        assert "lesson.example" in policy["targets"]
        with database.SessionLocal() as db:
            db.add(models.AppWebRule(
                device_id=device_id, rule_type="WEBSITE", target_value="sub.blocked.example", action="ALLOW",
            ))
            db.commit()
        policy = extension.get("/web-tracking/policy").json()
        assert "sub.blocked.example" not in policy["targets"]
        assert extension.post("/web-tracking/usage", json={
            "host": "sub.blocked.example", "duration_seconds": 15,
        }).status_code == 403
        assert parent.delete("/rules/" + explicit.json()["id"]).status_code == 200
        assert "blocked.example" not in extension.get("/web-tracking/policy").json()["blocked"]

        assert parent.delete(f"/children/{child['id']}").status_code == 200


def test_curfew_defaults_to_vietnam_and_honors_saved_timezone(parent_credentials, monkeypatch, tmp_path):
    from datetime import datetime, timezone
    from zoneinfo import ZoneInfo

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.services import curfew

    engine = create_engine(f"sqlite:///{tmp_path / 'curfew.db'}")
    models.Base.metadata.create_all(engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine))
    instant = datetime(2026, 11, 20, 16, 45, tzinfo=timezone.utc)

    def clock(timezone_name):
        return instant.astimezone(ZoneInfo(timezone_name))

    monkeypatch.setattr(curfew, "curfew_clock", clock)
    try:
        with database.SessionLocal() as db:
            db.add_all([
                models.TimeLimit(category="LEARNING", bedtime="21:30", wakeup_time="07:00"),
                models.TimeLimit(category="OVERALL", bedtime="00:55", wakeup_time="06:00"),
            ])
            db.commit()
        with (
            TestClient(main.app, headers=basic(parent_credentials)) as parent,
            TestClient(main.app) as agent,
            TestClient(main.app) as child,
        ):
            profile, credential = enroll(parent, agent, "Curfew test", "test-curfew")
            device_id, token = credential.split(".")
            assert child.post("/children/login", headers={
                "Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}",
            }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
            web_token = child.get("/web-tracking/session").json()["token"]

            def browser_restriction():
                response = child.get("/web-tracking/policy", headers={"Authorization": f"Bearer {web_token}"})
                assert response.status_code == 200
                return response.json()["restriction"]

            rule = parent.post("/rules/", json={
                "rule_type": "WEBSITE", "target_value": "lesson.example", "action": "ALLOW",
            })
            assert rule.status_code == 201
            website = {"target": "https://lesson.example", "rule_type": "WEBSITE"}
            assert agent.post("/check-permission/", json=website).json()["allowed"] is True
            assert parent.get("/curfew/").json()["timezone"] == "Asia/Ho_Chi_Minh"
            assert (
                parent.post("/curfew/", json={
                    "bedtime": "00:55", "wakeup_time": "06:00", "timezone": "Asia/Tokyo",
                }).json()["current_time"] == "01:45"
            )
            assert agent.post("/check-permission/", json=website).json()["is_curfew"] is True
            schedule = {"bedtime": "00:55", "wakeup_time": "06:00"}
            assert parent.post("/curfew/", json=schedule).json()["timezone"] == "Asia/Tokyo"
            with agent.websocket_connect("/ws/relay/test-curfew") as socket:
                assert socket.receive_json()["type"] == "MACHINE_LOCK_STATE"
                result = parent.post("/curfew/", json={**schedule, "timezone": "Asia/Ho_Chi_Minh"})
                assert result.status_code == 200, result.text
                assert socket.receive_json() == {"type": "CURFEW_UPDATED", **result.json()}
            assert result.json() == {
                "bedtime": "00:55",
                "wakeup_time": "06:00",
                "timezone": "Asia/Ho_Chi_Minh",
                "current_time": "23:45",
                "server_time": "2026-11-20T16:45:00Z",
                "is_within_curfew": False,
            }
            assert agent.post("/check-permission/", json=website).json()["allowed"] is True
            stats = agent.get("/usage-stats/").json()
            assert stats["is_bedtime"] is False
            assert stats["timezone"] == result.json()["timezone"]
            assert stats["server_time"] == result.json()["server_time"]
            assert browser_restriction() is None
            assert agent.get("/devices/test-curfew/config").json()["bedtime"] == "00:55"
            assert parent.get("/onboarding/config").json()["bedtime"] == "00:55"

            instant = datetime(2026, 11, 20, 17, 54, tzinfo=timezone.utc)
            assert agent.post("/check-permission/", json=website).json()["allowed"] is True
            instant = datetime(2026, 11, 20, 17, 55, tzinfo=timezone.utc)
            blocked = agent.post("/check-permission/", json=website).json()
            assert blocked["is_curfew"] is True
            assert "00:55" in blocked["reason"]
            assert agent.get("/usage-stats/").json()["is_bedtime"] is True
            assert browser_restriction() == "curfew"
            instant = datetime(2026, 11, 20, 23, 0, tzinfo=timezone.utc)
            assert agent.post("/check-permission/", json=website).json()["allowed"] is True
            assert browser_restriction() is None

            assert parent.post("/curfew/", json={"bedtime": "23:55", "wakeup_time": "06:30"}).status_code == 200
            instant = datetime(2026, 11, 21, 16, 54, tzinfo=timezone.utc)
            assert browser_restriction() is None
            instant = datetime(2026, 11, 21, 16, 55, tzinfo=timezone.utc)
            assert browser_restriction() == "curfew"
            instant = datetime(2026, 11, 21, 23, 30, tzinfo=timezone.utc)
            assert browser_restriction() is None

            assert parent.post("/curfew/", json={"bedtime": "24:55"}).status_code == 422
            assert parent.post("/curfew/", json={"timezone": "Invalid/Zone"}).status_code == 422
            assert parent.get("/curfew/").json()["timezone"] == "Asia/Ho_Chi_Minh"
    finally:
        engine.dispose()


def test_content_check_distinguishes_domain_policy_and_supplied_text(parent_credentials):
    with TestClient(main.app, headers=basic(parent_credentials)) as parent:
        def check(**data):
            return parent.post("/ai/content-check", json=data)

        assert check().status_code == 422
        assert check(image_base64="dGVzdA==").status_code == 422
        assert check(url="https://school.example/lesson-about-porn").json()["is_safe"] is True
        assert check(url="https://test-p0rn.example/").json()["suggested_action"] == "BLOCK_AND_CLOSE"
        assert check(text_content="Hướng dẫn cá cược trực tuyến").json()["suggested_action"] == "WARN"


def test_report_labels_vnoi_and_previously_recorded_adult_usage(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
        TestClient(main.app) as extension,
    ):
        profile, credential = enroll(parent, agent, "Domain reporting test", "test-domain-report")
        device_id, token = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        session = child.get("/web-tracking/session").json()
        extension.headers["Authorization"] = f"Bearer {session['token']}"

        adult_host = "hihisex.men"
        learning_host = "oj.vnoi.info"
        with database.SessionLocal() as db:
            db.add(models.MinimalTelemetryLog(
                device_id=device_id, app_name=adult_host, domain=adult_host, duration_seconds=9,
            ))
            db.commit()

        def submit_usage(host):
            return extension.post("/web-tracking/usage", json={"host": host, "duration_seconds": 17})

        assert submit_usage(adult_host).status_code == 403
        assert submit_usage(learning_host).status_code == 201
        assert extension.post("/web-tracking/alert", json={"host": adult_host}).status_code == 200
        assert any(
            alert["target_value"] == adult_host and alert["category"] == "ADULT_WEBSITE"
            for alert in parent.get("/alerts/").json()
        )

        report = parent.get(f"/usage-stats/?child_id={profile['id']}").json()
        items = {item["app_name"]: item for item in report["items"]}
        assert items[adult_host]["category"] == "Nội dung 18+"
        assert items[adult_host]["remaining_formatted"] == "Chặn theo bộ lọc"
        assert items[learning_host]["tag"] == "LEARNING"
        assert report["adult_seconds"] == 9
        assert report["learning_seconds"] == 17
        assert report["unclassified_seconds"] == 0
        assert report["total_seconds"] == 26


def test_youtube_approval_counts_as_entertainment(parent_credentials, monkeypatch, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'youtube.db'}")
    models.Base.metadata.create_all(engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine))
    try:
        with (
            TestClient(main.app, headers=basic(parent_credentials)) as parent,
            TestClient(main.app) as agent,
            TestClient(main.app) as child_browser,
            TestClient(main.app) as extension,
        ):
            assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
            profile, credential = enroll(parent, agent, "YouTube test", "youtube")
            assert parent.post("/rules/", json={
                "rule_type": "WEBSITE", "target_value": "youtube.com", "action": "ASK", "time_limit_minutes": 60,
            }).status_code == 201
            other = parent.post("/children/", json={"name": "Other profile", "pin": "2580"}).json()
            device_id, token = credential.split(".")
            enrollment = {"Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}"}
            login = child_browser.post("/children/login", headers=enrollment, json={
                "child_id": profile["id"], "pin": "2580",
            })
            assert login.status_code == 200

            before = child_browser.get("/web-tracking/session").json()
            assert "youtube.com" in before["ask"]
            assert "youtube.com" not in before["targets"]

            pending = child_browser.post("/requests/", json={
                "request_type": "PERMISSION_WEB", "target_detail": "https://www.youtube.com/",
                "reason_from_child": "Giải trí", "requested_minutes": 30,
            })
            assert pending.status_code == 201
            request_id = pending.json()["id"]
            assert parent.patch(f"/requests/{request_id}", json={"status": "APPROVED"}).status_code == 200

            target = {"target": "https://www.youtube.com/", "rule_type": "WEBSITE"}
            permission = child_browser.post("/check-permission/", json=target).json()
            assert permission["allowed"] is True
            assert permission["time_limit_minutes"] == 30

            session = child_browser.get("/web-tracking/session").json()
            assert "youtube.com" not in session["ask"]
            assert "youtube.com" in session["targets"]
            extension.headers["Authorization"] = f"Bearer {session['token']}"
            assert extension.post("/web-tracking/usage", json={
                "host": "www.youtube.com", "duration_seconds": 17,
            }).status_code == 201

            stats = parent.get(f"/usage-stats/?child_id={profile['id']}").json()
            [item] = stats["items"]
            assert item["app_name"] == "youtube.com"
            assert item["tag"] == "ENTERTAINMENT"
            assert item["duration_formatted"] == "17 giây"
            assert item["time_limit_minutes"] == 30
            assert item["remaining_formatted"] == "Còn 29 phút 43 giây"
            assert stats["entertainment_seconds"] == 17
            assert stats["entertainment_formatted"] == "17 giây"

            def youtube_rule(browser, path):
                rules = browser.get(path).raise_for_status().json()
                return next(rule for rule in rules if rule["target_value"] == "youtube.com")

            applied = youtube_rule(parent, f"/rules/?child_id={profile['id']}")
            assert (applied["action"], applied["time_limit_minutes"], applied["used_seconds"]) == ("ALLOW", 30, 17)
            assert applied["remaining_formatted"] == item["remaining_formatted"]
            for path in ("/rules/", f"/rules/?child_id={other['id']}"):
                saved = youtube_rule(parent, path)
                assert (saved["action"], saved["time_limit_minutes"], saved["used_seconds"]) == ("ASK", 60, 0)
            assert youtube_rule(agent, f"/rules/?child_id={other['id']}") == applied

            with database.SessionLocal() as db:
                db.add(models.MinimalTelemetryLog(
                    device_id=device_id, app_name="youtube.com", domain="youtube.com", duration_seconds=1782,
                ))
                db.commit()
            assert child_browser.post("/check-permission/", json=target).json()["allowed"] is True
            assert extension.post("/web-tracking/usage", json={
                "host": "youtube.com", "duration_seconds": 1,
            }).status_code == 201
            assert child_browser.post("/check-permission/", json=target).json()["is_expired"] is True
            expired = youtube_rule(parent, f"/rules/?child_id={profile['id']}")
            assert expired["used_seconds"] == 1800
            assert expired["is_expired"] is True
    finally:
        engine.dispose()


def test_free_browsing_blocks_adult_domains_and_enforces_website_limits(parent_credentials, monkeypatch, tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from agent import web_policy

    engine = create_engine(f"sqlite:///{tmp_path / 'browsing.db'}")
    models.Base.metadata.create_all(engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine))
    monkeypatch.setattr(web_policy, "_additional_hosts", frozenset())
    monkeypatch.setattr(web_policy, "_next_domain_check", 0)
    feed = tmp_path / "adult-domains.txt"
    feed.write_text("example-filtered.test\n", encoding="utf-8")
    monkeypatch.setenv("ADULT_DOMAINS_FILE", str(feed))

    try:
        with (
            TestClient(main.app, headers=basic(parent_credentials)) as parent,
            TestClient(main.app) as agent,
            TestClient(main.app) as child,
            TestClient(main.app) as extension,
        ):
            assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
            profile, credential = enroll(parent, agent, "Free browsing test", "free-browser")
            device_id, token = credential.split(".")
            assert child.post("/children/login", headers={
                "Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}",
            }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
            state = child.get("/web-tracking/session").json()
            assert state["track_unrestricted"] is True
            assert "example-filtered.test" in state["adult"]
            extension.headers["Authorization"] = f"Bearer {state['token']}"

            def access(host):
                return child.post("/check-permission/", json={"target": host, "rule_type": "WEBSITE"}).json()

            assert access("ordinary.example")["allowed"] is True
            assert extension.post("/web-tracking/usage", json={"host": "ordinary.example", "duration_seconds": 13}).status_code == 201
            report = parent.get(f"/usage-stats/?child_id={profile['id']}").json()
            assert report["unclassified_seconds"] == 13
            assert report["items"][0]["category"] == "Chưa phân loại"
            assert report["items"][0]["time_limit_minutes"] == 0
            assert report["items"][0]["is_expired"] is False

            configured = parent.post("/rules/", json={
                "rule_type": "WEBSITE", "target_value": "lesson.example",
                "action": "ASK", "time_limit_minutes": 1,
            })
            assert configured.status_code == 201
            assert access("lesson.example")["requires_permission"] is True
            assert "lesson.example" in extension.get("/web-tracking/policy").json()["ask"]

            def approve(kind, minutes):
                response = child.post("/requests/", json={
                    "request_type": kind, "target_detail": "lesson.example",
                    "reason_from_child": "Bài tập", "requested_minutes": minutes,
                })
                assert response.status_code == 201, response.text
                decided = parent.patch(f"/requests/{response.json()['id']}", json={"status": "APPROVED"})
                assert decided.status_code == 200, decided.text

            approve("PERMISSION_WEBSITE", 2)
            assert access("lesson.example")["time_limit_minutes"] == 1
            receipt = extension.post("/web-tracking/usage", json={
                "host": "lesson.example", "duration_seconds": 65,
            })
            assert receipt.status_code == 201
            assert receipt.json()["recorded_seconds"] == 60
            assert receipt.json()["remaining_seconds"] == 0
            assert access("lesson.example")["is_expired"] is True
            policy = extension.get("/web-tracking/policy").json()
            assert policy["expired_usage"]["lesson.example"] == 60
            assert "lesson.example" in policy["expired"]
            approve("WEB_TIME_EXTENSION", 5)
            assert access("lesson.example")["time_limit_minutes"] == 6
            assert "lesson.example" in extension.get("/web-tracking/policy").json()["targets"]

            assert access("example-filtered.test")["allowed"] is False
            assert extension.post("/web-tracking/alert", json={"host": "ordinary.example"}).status_code == 422
            for host in ("www.example-filtered.test", "example-filtered.test"):
                response = extension.post("/web-tracking/alert", json={"host": host})
                assert response.status_code == 200
            [alert] = parent.get("/alerts/").json()
            assert alert["target_value"] == "example-filtered.test"
            assert alert["attempt_count"] == 3
            assert alert["child_name"] == "Free browsing test"

            feed.write_text("updated-filter.test\n", encoding="utf-8")
            monkeypatch.setattr(web_policy, "_next_domain_check", 0)
            policy = extension.get("/web-tracking/policy").json()
            assert policy["adult"] == ["updated-filter.test"]
    finally:
        engine.dispose()



def test_suspected_content_warns_without_blocking_until_parent_decides(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        profile, credential = enroll(parent, agent, "Metadata test", "metadata-test")
        device_id, token = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        web_token = child.get("/web-tracking/session").json()["token"]
        headers = {"Authorization": f"Bearer {web_token}"}
        host = "unclassified-metadata.example"
        route = "/web-tracking/content-warning"
        assert agent.post(route, json={"host": host}).status_code == 401
        for target in ("oj.vnoi.info", host, host, "www.youtube.com"):
            assert child.post(route, headers=headers, json={"host": target}).status_code == 200
        warnings = [a for a in parent.get("/alerts/").json() if a["category"] == "SUSPECTED_ADULT_WEBSITE"]
        assert [(item["target_value"], item["attempt_count"]) for item in warnings] == [(host, 2)]
        platform = [a for a in parent.get("/alerts/").json() if a["category"] == "SUSPECTED_PLATFORM_CONTENT"]
        assert [item["target_value"] for item in platform] == ["youtube.com"]
        assert host not in child.get("/web-tracking/policy", headers=headers).json()["blocked"]
        assert parent.post("/rules/", json={
            "rule_type": "WEBSITE", "target_value": host, "action": "BLOCK",
        }).status_code == 201
        assert host in child.get("/web-tracking/policy", headers=headers).json()["blocked"]



def test_approvals_expire_at_household_midnight_and_app_aliases_share_usage(parent_credentials, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from zoneinfo import ZoneInfo

    from app.services import curfew

    utc_now = datetime.now(timezone.utc)
    midnight = (utc_now.astimezone(ZoneInfo("Asia/Ho_Chi_Minh")) + timedelta(days=1)).replace(
        hour=0, minute=0, second=0, microsecond=0,
    )
    instant = midnight - timedelta(seconds=1)

    def clock(timezone_name):
        return instant.astimezone(ZoneInfo(timezone_name))

    monkeypatch.setattr(main, "curfew_clock", clock)
    monkeypatch.setattr(curfew, "curfew_clock", clock)
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
    ):
        assert parent.post("/curfew/", json={
            "bedtime": "00:00", "wakeup_time": "00:00", "timezone": "Asia/Ho_Chi_Minh",
        }).status_code == 200
        profile, _ = enroll(parent, agent, "Daily approvals", "daily-approvals")
        web = {"target": "daily-demo.example", "rule_type": "WEBSITE"}
        app = {"target": "WinWord.exe", "rule_type": "APP"}
        for target, rule_type, action in [
            ("daily-demo.example", "WEBSITE", "ASK"), ("word", "APP", "ALLOW"),
        ]:
            assert parent.post("/rules/", json={
                "target_value": target, "rule_type": rule_type, "action": action, "time_limit_minutes": 1,
            }).status_code == 201

        for request_type, target in [
            ("TIME_EXTENSION", ""), ("PERMISSION_WEB", "daily-demo.example"),
            ("WEB_TIME_EXTENSION", "daily-demo.example"),
        ]:
            pending = agent.post("/requests/", json={
                "request_type": request_type, "target_detail": target, "requested_minutes": 15,
            })
            assert pending.status_code == 201
            url = f"/requests/{pending.json()['id']}"
            assert parent.patch(url, json={"status": "APPROVED"}).status_code == 200
            assert parent.patch(url, json={"status": "APPROVED"}).status_code == 409

        assert agent.get("/usage-stats/").json()["daily_limit_minutes"] == 135
        assert agent.post("/check-permission/", json=web).json()["time_limit_minutes"] == 16
        assert agent.post("/telemetry/", json={"app_name": "winword.exe", "duration_seconds": 60}).status_code == 201
        rules = agent.get("/rules/").json()
        word = next(rule for rule in rules if rule["target_value"] == "word")
        assert word["used_seconds"] == 60
        assert word["is_expired"]
        assert agent.post("/check-permission/", json=app).json()["is_expired"]

        app_request = agent.post("/requests/", json={
            "request_type": "APP_TIME_EXTENSION", "target_detail": "WinWord.exe", "requested_minutes": 15,
        })
        assert app_request.status_code == 201
        assert parent.patch(f"/requests/{app_request.json()['id']}", json={"status": "APPROVED"}).status_code == 200
        assert agent.post("/check-permission/", json=app).json()["time_limit_minutes"] == 16
        late_request = agent.post("/requests/", json={
            "request_type": "TIME_EXTENSION", "requested_minutes": 10,
        })
        assert late_request.status_code == 201

        instant = midnight
        assert parent.patch(f"/requests/{late_request.json()['id']}", json={"status": "APPROVED"}).status_code == 409
        stats = agent.get("/usage-stats/").json()
        assert stats["daily_limit_minutes"] == 120
        assert stats["extension_label"] is None
        assert agent.post("/check-permission/", json=web).json()["requires_permission"]
        app_next_day = agent.post("/check-permission/", json=app).json()
        assert app_next_day["allowed"]
        assert app_next_day["time_limit_minutes"] == 1
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_app_extension_and_usage_retries_count_once(parent_credentials):
    from uuid import uuid4

    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
        profile, credential = enroll(parent, agent, "Retry test", "retry-fixture")
        device_id, secret = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(secret)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        web_token = child.get("/web-tracking/session").json()["token"]
        headers = {"Authorization": f"Bearer {web_token}"}

        assert parent.post("/rules/", json={
            "rule_type": "APP", "target_value": "notepad.exe", "action": "ALLOW", "time_limit_minutes": 30,
        }).status_code == 201
        sample = {"app_name": "notepad.exe", "duration_seconds": 1800, "event_id": str(uuid4())}
        for _ in range(2):
            assert agent.post("/telemetry/", json=sample).status_code == 201

        for request_type, expected_limit in [("PERMISSION_APP", 45), ("APP_TIME_EXTENSION", 60)]:
            pending = child.post("/requests/", json={
                "request_type": request_type, "target_detail": "notepad.exe", "requested_minutes": 15,
            })
            assert pending.status_code == 201
            assert parent.patch(f"/requests/{pending.json()['id']}", json={"status": "APPROVED"}).status_code == 200
            result = child.post("/check-permission/", json={"target": "notepad.exe", "rule_type": "APP"}).json()
            assert result["allowed"]
            assert result["used_seconds"] == 1800
            assert result["time_limit_minutes"] == expected_limit

        batch = {"host": "unrestricted-retry.example", "duration_seconds": 17, "event_id": str(uuid4())}
        first = child.post("/web-tracking/usage", headers=headers, json=batch)
        retry = child.post("/web-tracking/usage", headers=headers, json=batch)
        assert first.status_code == retry.status_code == 201
        assert retry.json() == {**first.json(), "replayed": True}
        assert child.get("/usage-stats/").json()["total_seconds"] == 1817
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_rule_writes_normalize_app_names_and_preserve_legacy_blocks(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
    ):
        assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
        profile, _ = enroll(parent, agent, "Rules and aliases", "rule-aliases")
        rule = {"rule_type": "APP", "target_value": "test-app", "action": "ALLOW"}
        original = parent.post("/rules/", json=rule).json()
        updated = parent.post("/rules/", json={**rule, "target_value": "TEST-APP.exe", "action": "BLOCK"})
        assert updated.status_code == 201, updated.text
        assert updated.json()["id"] == original["id"]
        assert agent.post("/check-permission/", json={"target": "test-app.exe", "rule_type": "APP"}).json()["allowed"] is False

        with database.SessionLocal() as db:
            db.add_all([
                models.AppWebRule(id="legacy-A", rule_type="APP", target_value="legacy-app", action="ALLOW"),
                models.AppWebRule(id="legacy-B", rule_type="APP", target_value="legacy-app.exe", action="BLOCK"),
            ])
            db.commit()
        legacy = [r for r in agent.get("/rules/").json() if r["target_value"].startswith("legacy-app")]
        assert len(legacy) == 1
        assert legacy[0]["action"] == "BLOCK"
        assert parent.post("/rules/", json={**rule, "target_value": "legacy-app", "action": "ALLOW"}).status_code == 201
        assert agent.post("/check-permission/", json={"target": "legacy-app.exe", "rule_type": "APP"}).json()["allowed"] is True
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_child_report_limits_are_scoped_and_do_not_change_rule_actions(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as first_agent,
        TestClient(main.app) as second_agent,
    ):
        assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
        first, _ = enroll(parent, first_agent, "Scoped limit A", "scoped-limit-a")
        second, _ = enroll(parent, second_agent, "Scoped limit B", "scoped-limit-b")
        url = f"/children/{first['id']}/rule-limit/"
        rule = {"rule_type": "WEBSITE", "target_value": "scoped-limit.example", "time_limit_minutes": 30}
        permission = {"rule_type": "WEBSITE", "target": "scoped-limit.example"}

        assert parent.post("/rules/", json={**rule, "action": "ASK"}).status_code == 201
        patch = parent.patch(url, json={**rule, "time_limit_minutes": 15})
        assert patch.status_code == 200, patch.text
        assert patch.json()["action"] == "ASK"
        assert patch.json()["device_id"] == first["device"]["id"]
        assert first_agent.patch(url, json=rule).status_code == 401
        assert first_agent.post("/check-permission/", json=permission).json()["requires_permission"]
        assert second_agent.post("/check-permission/", json=permission).json()["requires_permission"]

        assert parent.post("/rules/", json={**rule, "action": "ALLOW"}).status_code == 201
        for client, expected_limit in ((first_agent, 15), (second_agent, 30)):
            assert client.post("/check-permission/", json=permission).json()["time_limit_minutes"] == expected_limit

        assert parent.post("/rules/", json={**rule, "action": "BLOCK"}).status_code == 201
        assert parent.patch(url, json={**rule, "time_limit_minutes": 0}).json()["action"] == "BLOCK"
        for client in (first_agent, second_agent):
            assert client.post("/check-permission/", json=permission).json()["allowed"] is False
        for profile in (first, second):
            assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_child_report_can_limit_an_app_without_an_existing_rule(parent_credentials):
    from agent.blocker import DEFAULT_BLOCKED_APPS, app_restriction

    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as first_agent,
        TestClient(main.app) as second_agent,
    ):
        first, _ = enroll(parent, first_agent, "App limit A", "new-app-limit-a")
        second, _ = enroll(parent, second_agent, "App limit B", "new-app-limit-b")
        url = f"/children/{first['id']}/rule-limit/"
        for target in ("scoped-notepad.exe", "RobloxPlayerBeta.exe"):
            assert first_agent.post("/telemetry/", json={"app_name": target, "duration_seconds": 60}).status_code == 201
        report = parent.get(f"/usage-stats/?child_id={first['id']}").json()
        items = {item["app_name"]: item for item in report["items"]}
        assert items["scoped-notepad.exe"]["can_set_limit"]
        assert not items["robloxplayerbeta.exe"]["can_set_limit"]
        assert not any(rule["target_value"] == "scoped-notepad" for rule in first_agent.get("/rules/").json())

        patch = {"rule_type": "APP", "target_value": "scoped-notepad.exe", "time_limit_minutes": 1}
        response = parent.patch(url, json=patch)
        assert response.status_code == 200, response.text
        assert response.json()["time_limit_minutes"] == 1
        assert response.json()["is_expired"] is True
        rules = [rule for rule in first_agent.get("/rules/").json() if rule["rule_type"] == "APP"]
        [limit] = [rule for rule in rules if rule["target_value"] == "scoped-notepad"]
        assert limit["action"] == "ALLOW"
        assert app_restriction(
            "scoped-notepad.exe", {"scoped-notepad"}, set(), DEFAULT_BLOCKED_APPS,
            {"scoped-notepad": (limit["used_seconds"], limit["time_limit_minutes"] * 60)},
        )[0] == "APP_LIMIT_REACHED"
        assert not any(rule["target_value"] == "scoped-notepad" for rule in second_agent.get("/rules/").json())
        assert parent.patch(url, json={**patch, "target_value": "RobloxPlayerBeta.exe"}).status_code == 409
        for profile in (first, second):
            assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_ordinary_permissions_do_not_shorten_existing_limits(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
    ):
        assert parent.post("/curfew/", json={"bedtime": "00:00", "wakeup_time": "00:00"}).status_code == 200
        profile, _ = enroll(parent, agent, "Existing limits", "existing-limits")
        for rule_type, target, limit in (
            ("WEBSITE", "existing-limit.example", 60), ("WEBSITE", "unlimited-rule.example", 0),
            ("APP", "existing-limit", 60), ("APP", "unlimited-rule", 0),
        ):
            assert parent.post("/rules/", json={
                "rule_type": rule_type, "target_value": target, "action": "ALLOW", "time_limit_minutes": limit,
            }).status_code == 201
            request_type = "PERMISSION_WEB" if rule_type == "WEBSITE" else "PERMISSION_APP"
            requested = agent.post("/requests/", json={
                "request_type": request_type, "target_detail": target, "requested_minutes": 15,
            })
            assert requested.status_code == 201, requested.text
            approved = parent.patch(f"/requests/{requested.json()['id']}", json={"status": "APPROVED"})
            assert approved.status_code == 200, approved.text
            result = agent.post("/check-permission/", json={"target": target, "rule_type": rule_type}).json()
            assert result["allowed"] and result["time_limit_minutes"] == limit
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_removing_every_rule_keeps_the_policy_empty_until_reset(parent_credentials):
    with TestClient(main.app, headers=basic(parent_credentials)) as parent:
        assert parent.post("/reset/rules").status_code == 200
        rules = parent.get("/rules/").json()
        assert len(rules) == 4
        for rule in rules:
            assert parent.delete(f"/rules/{rule['id']}").status_code == 200
        assert parent.get("/rules/").json() == []
    with TestClient(main.app, headers=basic(parent_credentials)) as parent:
        assert parent.get("/rules/").json() == []
        assert parent.post("/reset/rules").status_code == 200
        assert len(parent.get("/rules/").json()) == 4


def test_website_names_starting_with_system_process_prefixes_still_count(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        profile, credential = enroll(parent, agent, "System-like website", "system-like-domain")
        device_id, secret = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(secret)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        token = child.get("/web-tracking/session").json()["token"]
        headers = {"Authorization": f"Bearer {token}"}
        tracked = child.post("/web-tracking/usage", headers=headers, json={
            "host": "systemdesign.example", "duration_seconds": 35,
        })
        assert tracked.status_code == 201, tracked.text
        assert tracked.json()["daily_used_seconds"] == 35

        report = child.get("/usage-stats/").json()
        assert report["total_seconds"] == 35
        assert report["remaining_seconds"] == tracked.json()["daily_remaining"]
        assert report["items"][0]["app_name"] == "systemdesign.example"
        assert report["items"][0]["rule_type"] == "WEBSITE"
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_dashboard_counts_toward_the_device_quota_and_respects_locks(parent_credentials, monkeypatch):
    from app.services import curfew

    current_curfew = curfew.current_curfew
    bedtime = False

    def schedule(db):
        return current_curfew(db).model_copy(update={"is_within_curfew": bedtime})

    monkeypatch.setattr(main, "current_curfew", schedule)
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        profile, credential = enroll(parent, agent, "Browser UI", "browser-ui")
        device_id, secret = credential.split(".")
        try:
            assert child.post("/children/login", headers={
                "Authorization": f"Bearer {device_id}.{security.dashboard_key(secret)}",
            }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
            session = child.get("/web-tracking/session").json()
            assert session["dashboard_reports_usage"] and session["track_browser_pages"]
            assert not session["track_browser_ui"]
            headers = {"Authorization": f"Bearer {session['token']}"}
            batch = {"host": None, "dashboard": True, "duration_seconds": 4}
            receipt = child.post("/web-tracking/usage", headers=headers, json=batch).json()
            assert receipt["recorded_seconds"] == 4

            report = child.get("/usage-stats/").json()
            assert report["total_seconds"] == 4
            assert report["remaining_seconds"] == receipt["daily_remaining"]
            assert 0 <= report["latest_usage_age_ms"] < 6000
            assert report["items"][0]["app_name"] == "trình duyệt"
            assert not report["items"][0]["can_set_limit"]

            bedtime = True
            during_curfew = child.post("/web-tracking/usage", headers=headers, json=batch).json()
            assert during_curfew["recorded_seconds"] == 0 and during_curfew["paused"]
            bedtime = False
            with database.SessionLocal() as db:
                db.add(models.DeviceManualLock(device_id=device_id, locked=True, revision=1))
                db.commit()
            assert child.get("/web-tracking/policy", headers=headers).json()["manual_locked"]
            locked = child.post("/web-tracking/usage", headers=headers, json=batch).json()
            assert locked["recorded_seconds"] == 0 and locked["paused"]
            report = child.get("/usage-stats/").json()
            assert report["manual_locked"] and report["total_seconds"] == 4
        finally:
            assert parent.delete(f"/children/{profile['id']}").status_code == 200


@pytest.mark.parametrize("reset_endpoint", ["/reset/usage", "/reset/daily", "/reset/all"])
def test_usage_before_manual_reset_is_discarded(parent_credentials, monkeypatch, tmp_path, reset_endpoint):
    from datetime import datetime, timedelta, timezone
    from uuid import uuid4

    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    engine = create_engine(f"sqlite:///{tmp_path / 'usage-reset.db'}")
    models.Base.metadata.create_all(engine)
    monkeypatch.setattr(database, "SessionLocal", sessionmaker(bind=engine))
    try:
        with (
            TestClient(main.app, headers=basic(parent_credentials)) as parent,
            TestClient(main.app) as agent,
            TestClient(main.app) as child,
        ):
            profile, credential = enroll(parent, agent, "Usage reset", "usage-reset")
            device_id, token = credential.split(".")
            assert child.post("/children/login", headers={
                "Authorization": f"Bearer {device_id}.{security.dashboard_key(token)}",
            }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
            session = child.get("/web-tracking/session").json()
            headers = {"Authorization": f"Bearer {session['token']}"}
            assert session["usage_reset_at_ms"] == 0

            app = {"app_name": "notepad.exe", "duration_seconds": 10, "event_id": str(uuid4())}
            assert agent.post("/telemetry/", json=app).status_code == 201
            web = {"host": "lesson.example", "duration_seconds": 4, "event_id": str(uuid4()),
                   "usage_day": session["usage_day"], "usage_reset_at_ms": session["usage_reset_at_ms"]}
            assert child.post("/web-tracking/usage", headers=headers, json=web).json()["recorded_seconds"] == 4

            reset_at = datetime.now(timezone.utc)
            instant = reset_at + timedelta(seconds=2.8)

            class SampleClock(datetime):
                @classmethod
                def now(cls, tz):
                    return instant.astimezone(tz)

            monkeypatch.setattr(main, "datetime", SampleClock)
            monkeypatch.setattr(main.time, "time_ns", lambda: int(reset_at.timestamp() * 1000) * 1_000_000)
            assert parent.post(reset_endpoint).status_code == 200
            assert agent.get("/usage-stats/").json()["total_seconds"] == 0

            late_app = {**app, "event_id": str(uuid4()), "age_seconds": 30}
            for _ in range(2):
                assert agent.post("/telemetry/", json=late_app).json() == {"status": "ignored", "stale": True}
            assert agent.post("/telemetry/", json=app).status_code == 201
            for old_id in (web["event_id"], str(uuid4())):
                stale = child.post("/web-tracking/usage", headers=headers, json={**web, "event_id": old_id}).json()
                assert stale["stale"] and stale["recorded_seconds"] == 0
            assert agent.get("/usage-stats/").json()["total_seconds"] == 0

            after_reset = {**app, "event_id": str(uuid4()), "age_seconds": 0, "age_ms": 900}
            assert agent.post("/telemetry/", json=after_reset).status_code == 201
            assert agent.get("/usage-stats/").json()["total_seconds"] == 1
            policy = child.get("/web-tracking/policy", headers=headers).json()
            assert policy["usage_reset_at_ms"] == int(reset_at.timestamp() * 1000)
            current_web = {**web, "event_id": str(uuid4()), "usage_reset_at_ms": policy["usage_reset_at_ms"]}
            assert child.post("/web-tracking/usage", headers=headers, json=current_web).json()["recorded_seconds"] == 4
            assert agent.get("/usage-stats/").json()["total_seconds"] == 5
    finally:
        engine.dispose()


def test_web_usage_from_previous_household_day_never_reduces_new_budget(parent_credentials, monkeypatch):
    from datetime import datetime, timedelta
    from uuid import uuid4
    from zoneinfo import ZoneInfo

    from app.services import curfew

    midnight = datetime(2026, 12, 7, tzinfo=ZoneInfo("Asia/Ho_Chi_Minh"))
    instant = midnight - timedelta(seconds=1)

    def clock(timezone_name):
        return instant.astimezone(ZoneInfo(timezone_name))

    monkeypatch.setattr(main, "curfew_clock", clock)
    monkeypatch.setattr(curfew, "curfew_clock", clock)
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        assert parent.post("/curfew/", json={
            "bedtime": "00:00", "wakeup_time": "00:00", "timezone": "Asia/Ho_Chi_Minh",
        }).status_code == 200
        profile, credential = enroll(parent, agent, "Midnight website", "midnight-website")
        device_id, secret = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(secret)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        session = child.get("/web-tracking/session").json()
        headers = {"Authorization": f"Bearer {session['token']}"}
        assert session["usage_day"] == "2026-12-06"
        assert session["usage_day_start_ms"] == int((midnight - timedelta(days=1)).timestamp() * 1000)
        assert session["usage_day_end_ms"] == int(midnight.timestamp() * 1000)

        batch = {
            "host": "midnight-website.example", "duration_seconds": 10,
            "usage_day": "2026-12-06", "event_id": str(uuid4()),
        }
        assert child.post("/web-tracking/usage", headers=headers, json=batch).json()["recorded_seconds"] == 10
        instant = midnight
        policy = child.get("/web-tracking/policy", headers=headers).json()
        assert policy["usage_day"] == "2026-12-07"
        for old_id in (batch["event_id"], str(uuid4())):
            late = child.post("/web-tracking/usage", headers=headers, json={**batch, "event_id": old_id})
            assert late.status_code == 201, late.text
            assert late.json()["stale"]
            assert late.json()["recorded_seconds"] == late.json()["daily_used_seconds"] == 0
            assert late.json()["daily_remaining"] == 120 * 60
        new_batch = {**batch, "usage_day": policy["usage_day"], "event_id": str(uuid4())}
        assert child.post("/web-tracking/usage", headers=headers, json=new_batch).json()["recorded_seconds"] == 10
        assert child.get("/usage-stats/").json()["total_seconds"] == 10
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_request_duration_comes_from_the_numeric_field(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
    ):
        profile, _ = enroll(parent, agent, "Request duration", "request-duration")
        assert agent.post("/requests/", json={
            "request_type": "TIME_EXTENSION", "reason_from_child": None,
        }).status_code == 422
        for field in ("reason", "is_web"):
            assert agent.post("/alerts/", json={"target_value": "test.exe", field: None}).status_code == 422
        request = agent.post("/requests/", json={
            "request_type": "TIME_EXTENSION", "target_detail": "Xin thêm 15 phút",
            "category": "Bài tập", "requested_minutes": 45,
        })
        assert request.status_code == 201, request.text
        row = request.json()
        assert row["requested_minutes"] == 45
        assert row["target_detail"] == "Xin thêm 45 phút [Nhãn: Bài tập]"
        approved = parent.patch(f"/requests/{row['id']}", json={"status": "APPROVED"})
        assert approved.status_code == 200, approved.text
        assert agent.get("/usage-stats/").json()["daily_limit_minutes"] == profile["daily_limit_minutes"] + 45
        assert parent.delete(f"/children/{profile['id']}").status_code == 200


def test_onboarding_applies_daily_limit_and_full_reset_restores_defaults(parent_credentials):
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
    ):
        profile, _ = enroll(parent, agent, "Onboarding", "onboarding")
        assert parent.post("/curfew/", json={
            "bedtime": "00:00", "wakeup_time": "00:00", "timezone": "UTC",
        }).status_code == 200
        saved = parent.post("/onboarding/setup", json={
            "learning_limit_minutes": 25, "bedtime": "13:00", "wakeup_time": "13:00",
            "allowed_sites": ["https://example.org/learning"], "blocked_sites": ["Notepad.EXE"],
        })
        assert saved.status_code == 200, saved.text
        assert parent.get("/onboarding/config").json()["daily_limit_minutes"] == 25
        assert agent.get("/usage-stats/").json()["daily_limit_minutes"] == 25
        rules = {(rule["rule_type"], rule["target_value"]): rule for rule in agent.get("/rules/").json()}
        assert rules["APP", "Notepad.EXE"]["action"] == "BLOCK"
        assert rules["WEBSITE", "example.org"]["action"] == "ALLOW"
        assert agent.post("/check-permission/", json={
            "rule_type": "APP", "target": "notepad.exe",
        }).json()["allowed"] is False
        added = parent.post("/children/", json={"name": "Onboarding default", "pin": "2580"})
        assert added.status_code == 201, added.text
        assert added.json()["daily_limit_minutes"] == 25

        assert parent.post("/reset/all").status_code == 200
        curfew = parent.get("/curfew/").json()
        assert (curfew["bedtime"], curfew["wakeup_time"], curfew["timezone"]) == (
            "22:00", "06:00", "Asia/Ho_Chi_Minh",
        )
        assert parent.get("/onboarding/config").json()["daily_limit_minutes"] == 120
        assert agent.get("/usage-stats/").json()["daily_limit_minutes"] == 120
        assert parent.delete(f"/children/{profile['id']}").status_code == 200
        assert parent.delete(f"/children/{added.json()['id']}").status_code == 200


def test_browser_policy_reports_the_end_of_an_overnight_curfew(parent_credentials, monkeypatch):
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from app.services import curfew

    timezone = ZoneInfo("Asia/Ho_Chi_Minh")
    instant = datetime(2026, 12, 7, 23, 15, tzinfo=timezone)
    monkeypatch.setattr(curfew, "curfew_clock", lambda name: instant.astimezone(ZoneInfo(name)))
    with (
        TestClient(main.app, headers=basic(parent_credentials)) as parent,
        TestClient(main.app) as agent,
        TestClient(main.app) as child,
    ):
        assert parent.post("/curfew/", json={
            "bedtime": "22:00", "wakeup_time": "06:00", "timezone": timezone.key,
        }).status_code == 200
        profile, credential = enroll(parent, agent, "Curfew end", "curfew-end")
        device_id, secret = credential.split(".")
        assert child.post("/children/login", headers={
            "Authorization": f"Bearer {device_id}.{security.dashboard_key(secret)}",
        }, json={"child_id": profile["id"], "pin": "2580"}).status_code == 200
        policy = child.get("/web-tracking/session").json()
        assert policy["restriction"] == "curfew"
        wakeup = datetime(2026, 12, 8, 6, tzinfo=timezone)
        assert policy["curfew_end_ms"] == int(wakeup.timestamp() * 1000)
        instant = wakeup
        policy = child.get("/web-tracking/session").json()
        assert policy["restriction"] is None
        assert policy["curfew_end_ms"] is None
        assert parent.delete(f"/children/{profile['id']}").status_code == 200
