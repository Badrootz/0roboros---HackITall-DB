"""Nothing a bot can reach reveals a tarpit; the site's server learns the truth via siteverify."""

import time
from datetime import timedelta

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

import app.trust.decide as decide_mod
from app.db import Device, GameResult, engine, now
from app.main import app
from app.routers import demo_bank
from app.sites import DEV_KEYS
from app.trust.decide import spot_check
from app.trust.engine import trust_for
from scripts.seed_demo import seed
from tests.test_flow import new_session, real_status, register, status, telemetry

client = TestClient(app)
LUMEN = {"Authorization": "Bearer " + DEV_KEYS.split(":", 1)[1]}


def session(amount=500):
    body = {"site": "lumen-bank", "action": "transfer", "amount": amount}
    return client.post("/api/sessions", json=body).json()["session_id"]


def play(sid, auth, player):
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], player)}
    return client.post("/api/verify", json=body, headers=auth)


def caught_bot():
    """A device already caught once (sure bot), then a new session where it plays the decoy."""
    _, auth = register("bot")
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    play(sid, auth, "bot")
    return auth, sid


def trusted_phone():
    device_id, auth = register("demo phone")
    with Session(engine) as db:
        seed(db, demo_device=device_id)
    return device_id, auth


@pytest.fixture(autouse=True)
def no_spot_checks(monkeypatch):
    monkeypatch.setattr(decide_mod, "spot_check", lambda session_id: False)
    demo_bank.reset()


# ---- what the bot can see -------------------------------------------------------------------


def test_bot_sees_success_and_nothing_else():
    auth, sid = caught_bot()
    assert status(sid) == {"shown_as": "success"}  # public: no "status" field at all
    assert real_status(sid) == "tarpit"

    sid2 = new_session()
    claim = client.post(f"/api/sessions/{sid2}/claim", headers=auth).json()
    assert claim["decision"] != "tarpit" and claim["challenge_kind"]
    r = play(sid2, auth, "human")
    assert r.json() == {"ok": True}  # no verdict / score / signals in session mode
    assert status(sid2) == {"shown_as": "success"}


def test_verify_without_session_still_returns_the_full_verdict():
    c = client.get("/api/challenge?kind=tilt-ball").json()
    body = {"challenge_id": c["id"], "telemetry": telemetry(c["seed"], "bot")}
    assert client.post("/api/verify", json=body).json()["verdict"] == "bot"


# ---- siteverify -----------------------------------------------------------------------------


def test_siteverify_tells_the_site_the_truth():
    _, sid = caught_bot()
    r = client.post("/api/siteverify", json={"session_id": sid}, headers=LUMEN).json()
    assert r["status"] == "tarpit" and r["action"] == "transfer" and r["decided_at"]
    assert "trust" not in r and set(r) == {"status", "decided_at", "action", "amount"}


def test_siteverify_needs_the_right_site_key(monkeypatch):
    sid = new_session()
    assert client.post("/api/siteverify", json={"session_id": sid}).status_code == 401
    bad = {"Authorization": "Bearer wrong"}
    assert client.post("/api/siteverify", json={"session_id": sid}, headers=bad).status_code == 401
    assert (
        client.post("/api/siteverify", json={"session_id": sid}, headers=LUMEN).json()["status"]
        == "pending"
    )

    monkeypatch.setenv("OROBOROS_SITE_KEYS", "lumen-bank:k1,other-shop:k2")
    other = {"Authorization": "Bearer k2"}
    r = client.post("/api/siteverify", json={"session_id": sid}, headers=other)
    assert r.status_code == 403  # a valid key, but for another site
    ok = client.post(
        "/api/siteverify", json={"session_id": sid}, headers={"Authorization": "Bearer k1"}
    )
    assert ok.status_code == 200
    # once real keys are configured, the dev default stops working
    assert (
        client.post("/api/siteverify", json={"session_id": sid}, headers=LUMEN).status_code == 401
    )


# ---- risk rules -----------------------------------------------------------------------------


def test_trusted_phone_small_transfer_is_allowed_big_one_needs_a_game():
    _, auth = trusted_phone()
    small, big = session(100), session(1500)
    assert client.post(f"/api/sessions/{small}/claim", headers=auth).json()["decision"] == "allow"
    claim = client.post(f"/api/sessions/{big}/claim", headers=auth).json()
    assert claim["decision"] == "challenge" and claim["challenge_kind"]


def test_spot_check_is_about_20_percent_and_deterministic(monkeypatch):
    monkeypatch.undo()  # the real spot_check, not the fixture's stub
    hits = [spot_check(f"s_{i}") for i in range(2000)]
    assert 0.17 < sum(hits) / len(hits) < 0.23
    assert hits == [spot_check(f"s_{i}") for i in range(2000)]


def test_spot_check_turns_an_allow_into_a_game(monkeypatch):
    _, auth = trusted_phone()
    monkeypatch.setattr(decide_mod, "spot_check", lambda session_id: True)
    sid = session(100)
    assert client.post(f"/api/sessions/{sid}/claim", headers=auth).json()["decision"] == "challenge"


def test_games_fade_when_the_last_game_is_older_than_a_week():
    device_id, _ = register()
    with Session(engine) as db:
        db.add(
            GameResult(
                device_id=device_id,
                kind="tilt-ball",
                human_score=0.9,
                verdict="human",
                created_at=now() - timedelta(days=10),
            )
        )
        db.commit()
        value, reason = trust_for(db, db.get(Device, device_id))[1]["games"]
    assert value == pytest.approx(0.45) and "halved" in reason


# ---- timing ---------------------------------------------------------------------------------


def test_tarpit_and_allow_take_the_same_time(monkeypatch):
    monkeypatch.setenv("OROBOROS_MIN_RESPONSE_MS", "200")
    _, good = trusted_phone()
    bad, _ = caught_bot()

    def timed(auth):
        sid = session(100)
        t = time.monotonic()
        assert client.post(f"/api/sessions/{sid}/claim", headers=auth).status_code == 200
        return time.monotonic() - t

    allow_t, decoy_t = timed(good), timed(bad)
    assert 0.2 <= allow_t < 0.35 and 0.2 <= decoy_t < 0.35


# ---- demo bank server -----------------------------------------------------------------------


def test_demo_bank_moves_money_only_when_really_allowed():
    start = client.get("/demo-bank/balance").json()["balance"]
    _, good = trusted_phone()
    sid = session(100)
    client.post(f"/api/sessions/{sid}/claim", headers=good)
    r = client.post("/demo-bank/transfer", json={"session_id": sid, "amount": 100}).json()
    assert r == {"shown": "success", "real": "done", "balance": start - 100}
    again = client.post("/demo-bank/transfer", json={"session_id": sid, "amount": 100})
    assert again.status_code == 409  # one verification, one transfer

    bad, _ = caught_bot()
    sid = session(500)
    client.post(f"/api/sessions/{sid}/claim", headers=bad)
    play(sid, bad, "human")  # decoy game
    r = client.post("/demo-bank/transfer", json={"session_id": sid, "amount": 500}).json()
    assert r == {"shown": "success", "real": "blocked_for_review", "balance": start - 100}


def test_demo_bank_refuses_pending_and_changed_amounts():
    _, good = trusted_phone()
    sid = session(100)
    assert (
        client.post("/demo-bank/transfer", json={"session_id": sid, "amount": 100}).status_code
        == 409
    )
    client.post(f"/api/sessions/{sid}/claim", headers=good)
    r = client.post("/demo-bank/transfer", json={"session_id": sid, "amount": 9000})
    assert r.status_code == 400  # verified 100, can't transfer 9000
