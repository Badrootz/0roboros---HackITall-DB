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
    """What the bank page / anyone can see."""
    return client.get(f"/api/sessions/{sid}").json()


def real_status(sid):
    """The truth (only siteverify / judge know it)."""
    with Session(engine) as db:
        return db.get(VerifySession, sid).status


def telemetry(seed, player):
    return [e.model_dump() for e in simulate(seed, player, rng_seed=1)]


def test_bot_flow_ends_in_tarpit_shown_as_success():
    device_id, auth = register("bot phone")
    sid = new_session()
    assert status(sid) == {"shown_as": "pending"} and real_status(sid) == "pending"

    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim["decision"] in ("challenge", "step_up") and claim["challenge_kind"]
    assert status(sid) == {"shown_as": "pending"} and real_status(sid) == "claimed"

    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    assert c["kind"] == "tilt-ball"
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "bot")}
    # in a session the app/bot learns nothing: no verdict, no score
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}

    # the site sees success; only the judge knows it was a tarpit
    assert status(sid) == {"shown_as": "success"} and real_status(sid) == "tarpit"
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
    assert status(sid2) == {"shown_as": "pending"} and real_status(sid2) == "claimed"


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
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}

    sid2 = new_session()
    claim = client.post(f"/api/sessions/{sid2}/claim", headers=auth).json()
    # never "tarpit" on the wire: a decoy game, the session is already marked inside
    assert claim["decision"] == "challenge" and claim["challenge_kind"]
    assert status(sid2) == {"shown_as": "pending"}
    with Session(engine) as db:
        assert db.get(VerifySession, sid2).decision == "tarpit"
    c = client.get(f"/api/challenge?session={sid2}", headers=auth).json()
    body = {"challenge_id": c["id"], "session_id": sid2, "telemetry": telemetry(c["seed"], "human")}
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}
    assert status(sid2) == {"shown_as": "success"} and real_status(sid2) == "tarpit"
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
    assert status(sid) == {"shown_as": "pending"} and real_status(sid) == "claimed"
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
    assert status(sid) == {"shown_as": "pending"} and real_status(sid) == "claimed"


def test_rune_in_a_session_when_oroboros_kinds_includes_it(monkeypatch):
    """Sessions default to tilt-ball/sword; with OROBOROS_KINDS widened a session hands out rune and serves it."""
    monkeypatch.setenv("OROBOROS_KINDS", "tilt-ball,sword,rune")
    device_id, auth = register("rune phone")
    with Session(engine) as db:
        for kind in ("tilt-ball", "sword"):
            db.add(GameResult(device_id=device_id, kind=kind, human_score=0.9, verdict="human", signals={}))
        db.commit()
    sid = new_session()
    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim == {"decision": "challenge", "challenge_kind": "rune"}
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    assert c["kind"] == "rune"
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": []}
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}


def test_session_game_kind_is_the_servers():
    """Red team 1 (docs/RED-TEAM.md): a bot can't swap the session's game for an easy scorer."""
    _, auth = register("kind swapper")
    sid = new_session()
    kind = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()["challenge_kind"]
    for other in ("baseline", "anything", "sword" if kind != "sword" else "rune"):
        r = client.get(f"/api/challenge?session={sid}&kind={other}", headers=auth)
        assert r.status_code == 400
    assert client.get(f"/api/challenge?session={sid}&kind={kind}", headers=auth).json()["kind"] == kind


def test_session_counts_only_its_own_challenge():
    _, auth = register("foreign challenge")
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = client.get("/api/challenge?kind=tilt-ball").json()  # fetched without the session
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "human")}
    assert client.post("/api/verify", json=body, headers=auth).status_code == 400
    assert real_status(sid) == "claimed"


def test_only_real_game_kinds():
    for kind in ("baseline", "anything"):
        assert client.get(f"/api/challenge?kind={kind}").status_code == 400
    assert client.get("/api/challenge").json()["kind"] == "tilt-ball"
