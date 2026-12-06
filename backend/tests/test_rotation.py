"""Which game where: the 3-game tutorial is always rune → zone → light; bank sessions rotate through
env OROBOROS_KINDS (default tilt-ball, sword). With the env widened, a session can still hand out
the light check / Find the zone and verify them end to end."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import Device, GameResult, VerifySession, engine
from app.main import app
from app.trust.decide import decide, rotation, session_kind, tutorial_kind
from tests import sim_zone, test_light

client = TestClient(app)


def _phone(games: int) -> tuple[str, dict]:
    d = client.post("/api/devices", json={"platform": "android", "model": "rotation"}).json()
    with Session(engine) as db:
        for i in range(games):
            kind = ("rune", "zone", "light", "tilt-ball", "sword")[i % 5]
            db.add(GameResult(device_id=d["device_id"], kind=kind, human_score=0.9, verdict="human", signals={}))
        db.commit()
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}


ALL = "tilt-ball,sword,rune,light,zone"


def test_default_session_games_are_tilt_ball_and_sword(monkeypatch):
    monkeypatch.delenv("OROBOROS_KINDS", raising=False)
    assert rotation() == ["tilt-ball", "sword"]
    with Session(engine) as db:
        got = [session_kind(db, db.get(Device, _phone(n)[0])) for n in range(3, 7)]
    assert got == ["sword", "tilt-ball", "sword", "tilt-ball"]  # alternates by games played


def test_session_during_the_tutorial_and_the_tarpit_decoy_use_session_games(monkeypatch):
    monkeypatch.delenv("OROBOROS_KINDS", raising=False)
    _, auth = _phone(1)  # still in the tutorial: a bank session asks for a session game, not zone
    sid = client.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}).json()[
        "session_id"
    ]
    assert client.post(f"/api/sessions/{sid}/claim", headers=auth).json()["challenge_kind"] == "sword"
    device_id, auth = _phone(3)
    with Session(engine) as db:
        db.add(GameResult(device_id=device_id, kind="sword", human_score=0.0, verdict="bot", signals={}))
        db.commit()
        assert decide(db, db.get(Device, device_id))[0] == "tarpit"
    sid = client.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}).json()[
        "session_id"
    ]
    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim == {"decision": "challenge", "challenge_kind": "tilt-ball"}  # decoy: 4 games → tilt-ball


@pytest.mark.parametrize(
    ("env", "expected"),
    [
        ("tilt-ball,sword", ["tilt-ball", "sword"]),  # the demo-safety switch
        (" light , sword,nonsense,baseline,light", ["light", "sword"]),  # unknown/no scorer ignored, no repeats
        ("", ["tilt-ball", "sword"]),
        ("nothing-real", ["tilt-ball", "sword"]),
    ],
)
def test_rotation_follows_oroboros_kinds(monkeypatch, env, expected):
    monkeypatch.setenv("OROBOROS_KINDS", env)
    assert rotation() == expected


def test_tutorial_is_rune_zone_light_whatever_oroboros_kinds_says(monkeypatch):
    monkeypatch.setenv("OROBOROS_KINDS", "sword")
    with Session(engine) as db:
        got = [tutorial_kind(db, db.get(Device, _phone(played)[0])) for played in range(5)]
        assert session_kind(db, db.get(Device, _phone(4)[0])) == "sword"
    assert got == ["rune", "zone", "light", None, None]
    device_id, auth = _phone(1)
    assert client.get("/api/devices/me/onboarding", headers=auth).json()["next_kind"] == "zone"


def _session_game(games: int, kind: str, events) -> str:
    _, auth = _phone(games)
    sid = client.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}).json()[
        "session_id"
    ]
    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim == {"decision": "challenge", "challenge_kind": kind}
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    assert c["kind"] == kind
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": [e.model_dump() for e in events(c["seed"])]}
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}
    with Session(engine) as db:
        return db.get(VerifySession, sid).status


def test_a_session_hands_out_find_the_zone_and_verifies_it(monkeypatch):
    monkeypatch.setenv("OROBOROS_KINDS", ALL)
    # tutorial done + 1 game; 4 % 5 → the 5th game of the widened rotation = zone
    assert _session_game(4, "zone", lambda seed: sim_zone.simulate(seed, "human", rng_seed=2)) == "allowed"
    assert _session_game(4, "zone", lambda seed: sim_zone.simulate(seed, "bot")) == "tarpit"


def test_a_session_hands_out_the_light_check_and_verifies_it(monkeypatch):
    monkeypatch.setenv("OROBOROS_KINDS", ALL)
    _, auth = _phone(3)  # tutorial done; 3 % 5 → the 4th game of the widened rotation = light
    sid = client.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}).json()[
        "session_id"
    ]
    claim = client.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    assert claim == {"decision": "challenge", "challenge_kind": "light"}
    c = client.get(f"/api/challenge?session={sid}", headers=auth).json()
    assert c["kind"] == "light"
    events = [e.model_dump() for e in test_light.simulate(c["seed"], "face", rng_seed=1)]
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": events}
    assert client.post("/api/verify", json=body, headers=auth).json() == {"ok": True}
    with Session(engine) as db:
        assert db.get(VerifySession, sid).status == "allowed"
