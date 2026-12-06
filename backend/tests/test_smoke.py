from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)


def test_health():
    assert client.get("/api/health").json() == {"status": "ok"}


def test_challenge_roundtrip_is_one_shot():
    c = client.get("/api/challenge?kind=tilt-ball").json()
    telemetry = [
        {"t": i * 16 + (i % 3) * 5, "type": "pointer", "data": {"x": i}} for i in range(30)
    ]
    body = {"challenge_id": c["id"], "telemetry": telemetry}

    r = client.post("/api/verify", json=body)
    assert r.status_code == 200
    assert 0 <= r.json()["human_score"] <= 1

    # replaying the same challenge must fail
    assert client.post("/api/verify", json=body).status_code == 410

