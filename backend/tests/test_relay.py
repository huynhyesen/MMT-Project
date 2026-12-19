from base64 import b64encode

from fastapi.testclient import TestClient

from app import main, security


def test_machine_commands_require_agent_and_mirror_to_child_dashboard(parent_credentials):
    auth = b64encode(":".join(parent_credentials).encode()).decode()
    hwid = "relay-command-test"
    with TestClient(main.app, headers={"Authorization": f"Basic {auth}"}) as client:
        profile = client.post("/children/", json={"name": "Relay test", "pin": "2580"}).json()
        try:
            pairing = client.post("/devices/pair", json={
                "device_hwid": hwid,
                "pairing_code": profile["device"]["pairing_code"],
            })
            assert pairing.status_code == 200, pairing.text
            credential = pairing.json()["device_credential"]
            device_id, token = credential.split(".")
            enrollment = f"Bearer {device_id}.{security.dashboard_key(token)}"
            assert client.post("/children/login", headers={"Authorization": enrollment}, json={
                "child_id": profile["id"], "pin": "2580",
            }).status_code == 200

            command = {"target_hwid": hwid, "action": "LOCK_MACHINE"}
            agent_auth = {"Authorization": f"Bearer {credential}"}

            def device_status():
                return next(row["status"] for row in client.get("/devices/").json() if row["id"] == device_id)

            with client.websocket_connect("/ws/agent/child_pc_01") as dashboard:
                assert dashboard.receive_json() == {"type": "MACHINE_LOCK_STATE", "locked": False, "manual_lock_revision": 0}
                assert device_status() == "OFFLINE"
                assert client.post("/relay/command", json=command).status_code == 404
                assert client.post("/control/lock").status_code == 404
                assert client.post("/relay/command", json={**command, "action": "MESSAGE"}).status_code == 200
                assert dashboard.receive_json()["type"] == "MESSAGE"

                with client.websocket_connect(f"/ws/relay/{hwid}", headers=agent_auth) as agent:
                    assert agent.receive_json()["locked"] is False
                    assert device_status() == "ONLINE_WAN"
                    assert client.post("/relay/command", json=command).status_code == 200
                    for socket in (agent, dashboard):
                        event = socket.receive_json()
                        assert (event["type"], event["manual_lock_revision"]) == ("LOCK_MACHINE", 1)

            with client.websocket_connect("/ws/agent/child_pc_01") as dashboard:
                assert dashboard.receive_json() == {"type": "MACHINE_LOCK_STATE", "locked": True, "manual_lock_revision": 1}
                with client.websocket_connect(f"/ws/relay/{hwid}", headers=agent_auth) as agent:
                    assert agent.receive_json() == {"type": "MACHINE_LOCK_STATE", "locked": True, "manual_lock_revision": 1}
                    assert client.post("/control/unlock").status_code == 200
                    for socket in (agent, dashboard):
                        event = socket.receive_json()
                        assert (event["type"], event["manual_lock_revision"]) == ("UNLOCK_MACHINE", 2)

            with client.websocket_connect(f"/ws/relay/{hwid}", headers=agent_auth) as agent:
                assert agent.receive_json() == {"type": "MACHINE_LOCK_STATE", "locked": False, "manual_lock_revision": 2}
                assert client.post("/relay/command", json={**command, "action": "MESSAGE"}).status_code == 404
        finally:
            assert client.delete(f"/children/{profile['id']}").status_code == 200
