"""Friendly to humans, hard on bots: onboarding (A), people grace (B), tarpit only when sure (C)."""

import secrets
from datetime import timedelta

from fastapi.testclient import TestClient
from sqlmodel import Session

import app.routers.challenges as challenges_router
from app.auth import hash_token
from app.db import BleContactRow, Device, GameResult, RotatingIdRow, engine, now
from app.main import app
from app.models import Verdict
from app.trust.decide import decide
from app.trust.engine import NO_CONTACTS_VALUE, trust_for
from scripts.seed_demo import human_week
from tests.test_flow import new_session, real_status, register, status, telemetry

client = TestClient(app)


def _device(db: Session, age=timedelta(days=30)) -> Device:
    d = Device(
        id="d_f_" + secrets.token_hex(4),
        token_hash=hash_token(secrets.token_hex()),
        platform="android",
        model="test",
        created_at=now() - age,
    )
    db.add(d)
    db.commit()
    return d


def _game(db: Session, d: Device, verdict: str, score: float, minutes_ago: float, **signals):
    db.add(
        GameResult(
            device_id=d.id,
            kind="tilt-ball",
            human_score=score,
            verdict=verdict,
            signals=signals,
            created_at=now() - timedelta(minutes=minutes_ago),
        )
    )
    db.commit()


def _trusted(db: Session) -> Device:
    """A human with a normal week (routine, 8 good games, 3 good verifications)."""
    import random

    d = _device(db)
    human_week(db, d.id, random.Random(1))
    db.commit()
    return d


# ---- A: onboarding ----------------------------------------------------------------------------


def test_onboarding_progress_endpoint():
    _, auth = register()
    url = "/api/devices/me/onboarding"
    assert client.get(url).status_code == 401
    assert client.get(url, headers=auth).json() == {
        "games_done": 0,
        "games_needed": 3,
        "done": False,
        "next_kind": "tilt-ball",
    }

    expected_next = ["sword", "rune", None]
    for i in range(3):  # tutorial games: no session, but with the device token
        kind = client.get(url, headers=auth).json()["next_kind"]
        c = client.get(f"/api/challenge?kind={kind}").json()
        body = {"challenge_id": c["id"], "telemetry": telemetry(c["seed"], "human")}
        assert client.post("/api/verify", json=body, headers=auth).status_code == 200
        got = client.get(url, headers=auth).json()
        assert got["games_done"] == i + 1 and got["next_kind"] == expected_next[i]
    assert client.get(url, headers=auth).json()["done"] is True


def test_unsure_in_tutorial_does_not_count_but_later_it_does():
    with Session(engine) as db:
        d = _device(db, age=timedelta(days=1))
        _game(db, d, "unsure", 0.5, minutes_ago=30)
        _game(db, d, "human", 0.9, minutes_ago=20)
        value, reason = trust_for(db, d)[1]["games"]
        assert value == 0.9 and "tutorial" in reason
        assert decide(db, d) == ("challenge", "rune")  # still in the tutorial (2 of 3) -> 3rd game

        _game(db, d, "human", 0.9, minutes_ago=10)
        _game(db, d, "unsure", 0.5, minutes_ago=5)  # 4th game: tutorial is over → counts
        assert trust_for(db, d)[1]["games"][0] < 0.9


# ---- B: people grace period -------------------------------------------------------------------


def test_new_account_without_contacts_is_not_punished():
    with Session(engine) as db:
        d = _device(db, age=timedelta(0))
        _game(db, d, "human", 0.9, minutes_ago=5)
        with_people, parts = trust_for(db, d)
        without_people, _ = trust_for(db, d, with_social=False)
        assert with_people == without_people
        assert "counts 0%" in parts["people"][1]


def test_after_grace_no_contacts_is_neutral_not_zero():
    with Session(engine) as db:
        d = _device(db, age=timedelta(days=20))
        value, reason = trust_for(db, d)[1]["people"]
        assert value == NO_CONTACTS_VALUE and "counts" not in reason


def test_made_up_contacts_are_never_graced():
    with Session(engine) as db:
        honest, liar = _device(db, timedelta(days=1)), _device(db, timedelta(days=1))
        for d in (honest, liar):
            _game(db, d, "human", 0.9, minutes_ago=5)
        db.add(
            RotatingIdRow(
                device_id=liar.id, rotating_id="r_" + secrets.token_hex(6), valid_from=now()
            )
        )
        db.add(BleContactRow(device_id=liar.id, peer_id="r_nobody", seen_at=now(), rssi=-50))
        db.commit()
        assert trust_for(db, liar)[1]["people"][0] == 0
        assert trust_for(db, liar)[0] < trust_for(db, honest)[0]


def test_seeded_humans_have_margin_above_allow():
    from scripts.seed_demo import seed

    with Session(engine) as db:
        ids = seed(db)
        for name in ("Edy", "Mihai", "Ioana"):
            assert trust_for(db, db.get(Device, ids[name]))[0] >= 80, name


# ---- C: tarpit only when sure -----------------------------------------------------------------


def test_one_shaky_bot_verdict_means_play_again_not_tarpit():
    with Session(engine) as db:
        d = _trusted(db)
        _game(db, d, "bot", 0.25, minutes_ago=1)
        decision, kind = decide(db, d)
        assert decision == "step_up" and kind in ("tilt-ball", "sword", "rune")
        assert "penalties" not in trust_for(db, d)[1]["env"][1]


def test_second_bot_verdict_in_a_row_is_a_tarpit():
    with Session(engine) as db:
        d = _trusted(db)
        _game(db, d, "bot", 0.25, minutes_ago=2)
        _game(db, d, "bot", 0.28, minutes_ago=1)
        assert decide(db, d) == ("tarpit", None)


def test_very_low_score_or_env_flags_is_a_tarpit_at_once():
    with Session(engine) as db:
        low, flagged = _trusted(db), _trusted(db)
        _game(db, low, "bot", 0.1, minutes_ago=1)
        _game(db, flagged, "bot", 0.28, minutes_ago=1, env_flags=1.0)
        assert decide(db, low)[0] == "tarpit"
        assert decide(db, flagged)[0] == "tarpit"


def test_low_trust_without_bot_evidence_is_never_a_tarpit():
    with Session(engine) as db:
        d = _device(db, age=timedelta(0))
        for i in range(4):
            _game(db, d, "unsure", 0.35, minutes_ago=10 - i)
        trust = trust_for(db, d)[0]
        decision, kind = decide(db, d)
        assert trust < 40 and decision == "step_up" and kind


def test_shaky_bot_verdict_in_a_session_is_denied_not_tarpitted(monkeypatch):
    def shaky(challenge, telemetry):
        return Verdict(challenge_id=challenge.id, human_score=0.25, verdict="bot", signals={})

    monkeypatch.setattr(challenges_router, "score", shaky)
    _, auth = register()
    sid = new_session()
    client.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry(c["seed"], "bot")}
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}
    assert status(sid) == {"shown_as": "denied"} and real_status(sid) == "denied"

    sid2 = new_session()  # next time: play again (+ biometric), not a fake success
    assert client.post(f"/api/sessions/{sid2}/claim", headers=auth).json()["decision"] == "step_up"
