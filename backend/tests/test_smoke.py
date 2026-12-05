from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_challenge_roundtrip_is_one_shot():
    c = client.get("/api/challenge?kind=baseline").json()
    telemetry = [
        {"t": i * 16 + (i % 3) * 5, "type": "pointer", "data": {"x": i}} for i in range(30)
    ]
    body = {"challenge_id": c["id"], "telemetry": telemetry}

    r = client.post("/api/verify", json=body)
    assert r.status_code == 200
    assert 0 <= r.json()["human_score"] <= 1

    # replaying the same challenge must fail
    assert client.post("/api/verify", json=body).status_code == 410


def test_stub_endpoints_shapes():
    d = client.post("/api/devices", json={"platform": "android", "model": "Pixel 7"}).json()
    assert d["device_id"].startswith("d_") and d["device_token"]

    s = client.post(
        "/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}
    ).json()
    assert s["qr_url"] == f"oroboros://verify/{s['session_id']}"
    assert client.get(f"/api/sessions/{s['session_id']}").json()["shown_as"] in (
        "pending",
        "success",
        "denied",
    )
    assert client.post(f"/api/sessions/{s['session_id']}/claim").json()["decision"] in (
        "allow",
        "challenge",
        "step_up",
        "tarpit",
    )

    loc = {
        "day": "2026-12-05",
        "samples": 40,
        "places": 3,
        "regularity": 0.8,
        "moving_minutes": 95,
        "night_home": True,
        "mocked_samples": 0,
    }
    assert client.post("/api/signals/location", json=loc).json() == {"ok": True}
    ble = {"contacts": [{"peer_id": "r_x", "seen_at": "2026-12-05T10:00:00Z", "rssi": -60}]}
    assert client.post("/api/signals/ble", json=ble).json() == {"ok": True}
    rid = {"rotating_id": "r_x", "valid_from": "2026-12-05T10:00:00Z"}
    assert client.post("/api/signals/rotating-id", json=rid).json() == {"ok": True}

    j = client.get("/api/judge/devices").json()
    assert {"device_id", "label", "trust", "decision", "parts", "sessions"} <= j[0].keys()
