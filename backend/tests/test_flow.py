"""Full QR flow against the real DB: register → session → claim → challenge → verify → status."""

from datetime import timedelta

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import GameResult, VerifySession, engine, now
from app.main import app
from tests.sim_tilt_ball import simulate

client = TestClient(app)


def register(model="Pixel 7"):
    d = client.post("/api/devices", json={"platform": "android", "model": model}).json()
    assert d["device_id"].startswith("d_") and len(d["device_token"]) > 20
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}


def new_session():
    body = {"site": "lumen-bank", "action": "transfer", "amount": 500}
    s = client.post("/api/sessions", json=body).json()
    assert s["qr_url"] == f"oroboros://verify/{s['session_id']}"
    return s["session_id"]


def status(sid):
    return client.get(f"/api/sessions/{sid}").json()


def telemetry(seed, player):
    return [e.model_dump() for e in simulate(seed, player, rng_seed=1)]


def test_bot_flow_ends_in_tarpit_shown_as_success():
    device_id, auth = register("bot phone")
    sid = new_session()
    assert status(sid) == {"status": "pending", "shown_as": "pending"}

    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim["decision"] in ("challenge", "step_up") and claim["challenge_kind"]
    assert status(sid) == {"status": "claimed", "shown_as": "pending"}

    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    assert c["kind"] == "tilt-ball"
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "bot")}
    v = client.post("/api/verify", json=body, headers=auth).json()
    assert v["verdict"] == "bot"

    # the site sees success; only the judge knows it was a tarpit
    assert status(sid) == {"status": "tarpit", "shown_as": "success"}
    judged = {d["device_id"]: d for d in client.get("/api/judge/devices").json()}[device_id]
    assert judged["sessions"][0]["status"] == "tarpit"
    assert "last verdict: bot" in judged["parts"]["games"]["reason"]


def test_second_claim_is_409():
    _, a1 = register()
    _, a2 = register()
    sid = new_session()
    assert client.post(f"/api/sessions/{sid}/claim", headers=a1).status_code == 200
    assert client.post(f"/api/sessions/{sid}/claim", headers=a2).status_code == 409
    assert client.post(f"/api/sessions/{sid}/claim", headers=a1).status_code == 409


def test_device_endpoints_need_a_valid_token():
    sid = new_session()
    assert client.post(f"/api/sessions/{sid}/claim").status_code == 401
    bad = {"Authorization": "Bearer nope"}
    assert client.post(f"/api/sessions/{sid}/claim", headers=bad).status_code == 401
    assert client.post("/api/signals/rotating-id", json={}, headers=bad).status_code == 401


def test_one_human_game_alone_is_not_enough_for_allow():
    _, auth = register()
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    client.post(
        "/api/verify",
        headers=auth,
        json={
            "challenge_id": c["id"],
            "session_id": sid,
            "telemetry": telemetry(c["seed"], "human"),
        },
    )
    sid2 = new_session()
    # one good game but no routine / people / age yet → still has to play (next game: sword)
    claim = client.post(f"/api/sessions/{sid2}/claim", headers=auth).json()
    assert claim == {"decision": "challenge", "challenge_kind": "sword"}
    assert status(sid2) == {"status": "claimed", "shown_as": "pending"}


def test_another_device_cannot_play_my_session():
    _, a1 = register()
    _, a2 = register()
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=a1)
    c = client.get(f"/api/challenge?session={sid}", headers=a1).json()
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "bot")}
    assert client.post("/api/verify", json=body, headers=a2).status_code == 403


def test_signals_are_stored_per_device():
    device_id, auth = register()
    loc = {
        "day": "2026-12-05",
        "samples": 40,
        "places": 3,
        "regularity": 0.8,
        "moving_minutes": 95,
        "night_home": True,
        "mocked_samples": 0,
    }
    assert client.post("/api/signals/location", json=loc, headers=auth).json() == {"ok": True}
    assert client.post("/api/signals/location", json=loc, headers=auth).json() == {"ok": True}
    ble = {
        "contacts": [
            {"peer_id": "r_a", "seen_at": "2026-12-05T10:00:00Z", "rssi": -60},
            {"peer_id": "r_b", "seen_at": "2026-12-05T10:05:00Z", "rssi": -70},
        ]
    }
    assert client.post("/api/signals/ble", json=ble, headers=auth).json() == {"ok": True}
    rid = {"rotating_id": "r_me", "valid_from": "2026-12-05T10:00:00Z"}
    assert client.post("/api/signals/rotating-id", json=rid, headers=auth).json() == {"ok": True}

    judged = {d["device_id"]: d for d in client.get("/api/judge/devices").json()}[device_id]
    assert judged["parts"]["routine"]["reason"].startswith("1/7 days")  # same day replaced
    assert "2 one-sided" in judged["parts"]["people"]["reason"]  # the peers never saw us back


def test_caught_bot_is_tarpitted_on_next_claim():
    device_id, auth = register("bot phone")
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "bot")}
    assert client.post("/api/verify", json=body, headers=auth).json()["verdict"] == "bot"

    sid2 = new_session()
    claim = client.post(f"/api/sessions/{sid2}/claim", headers=auth).json()
    assert claim == {"decision": "tarpit", "challenge_kind": None}
    assert status(sid2) == {"status": "tarpit", "shown_as": "success"}
    judged = {d["device_id"]: d for d in client.get("/api/judge/devices").json()}[device_id]
    assert judged["decision"] == "tarpit"


def claimed_session_with_challenge():
    device_id, auth = register()
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    return device_id, auth, sid, c


def test_session_challenge_needs_the_claiming_device():
    _, auth, sid, _ = claimed_session_with_challenge()
    _, other = register()
    assert client.get(f"/api/challenge?session={sid}").status_code == 401
    bad = {"Authorization": "Bearer nope"}
    assert client.get(f"/api/challenge?session={sid}", headers=bad).status_code == 401
    assert client.get(f"/api/challenge?session={sid}", headers=other).status_code == 403
    assert client.get(f"/api/challenge?session={sid}", headers=auth).status_code == 200


def test_session_verify_needs_the_claiming_device():
    _, auth, sid, c = claimed_session_with_challenge()
    _, other = register()
    with_sid = {
        "challenge_id": c["id"],
        "session_id": sid,
        "telemetry": telemetry(c["seed"], "bot"),
    }
    linked_only = {"challenge_id": c["id"], "telemetry": with_sid["telemetry"]}
    assert client.post("/api/verify", json=with_sid).status_code == 401
    assert (
        client.post("/api/verify", json=linked_only).status_code == 401
    )  # challenge knows its session
    assert client.post("/api/verify", json=with_sid, headers=other).status_code == 403
    assert client.post("/api/verify", json=linked_only, headers=other).status_code == 403
    # rejected attempts did not burn the challenge or touch the session
    assert status(sid) == {"status": "claimed", "shown_as": "pending"}
    assert client.post("/api/verify", json=with_sid, headers=auth).status_code == 200


def test_verify_without_session_or_token_still_works():
    c = client.get("/api/challenge?kind=tilt-ball").json()
    body = {"challenge_id": c["id"], "telemetry": telemetry(c["seed"], "bot")}
    assert client.post("/api/verify", json=body).status_code == 200


def test_claim_restarts_the_two_minutes():
    _, auth = register()
    sid = new_session()
    with Session(engine) as db:  # pretend the QR has been on screen for 1:50
        s = db.get(VerifySession, sid)
        s.expires_at = now() + timedelta(seconds=10)
        db.add(s)
        db.commit()
    assert client.post(f"/api/sessions/{sid}/claim", headers=auth).status_code == 200
    with Session(engine) as db:
        left = db.get(VerifySession, sid).expires_at - now()
    assert timedelta(seconds=110) < left <= timedelta(minutes=2)


def test_unsure_last_verdict_means_play_again():
    device_id, auth = register()
    with Session(engine) as db:
        db.add(GameResult(device_id=device_id, kind="tilt-ball", human_score=0.5, verdict="unsure"))
        db.commit()
    sid = new_session()
    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim["decision"] in ("challenge", "step_up") and claim["challenge_kind"]
    assert status(sid) == {"status": "claimed", "shown_as": "pending"}
