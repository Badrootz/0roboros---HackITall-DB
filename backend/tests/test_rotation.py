"""Q24: the game rotation comes from env OROBOROS_KINDS; the tutorial stays tilt-ball/sword/rune;
a session can hand out the light check and verify it end to end."""

import pytest
from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import Device, GameResult, VerifySession, engine
from app.main import app
from app.trust.decide import next_kind, rotation
from tests import sim_zone, test_light

client = TestClient(app)


def _phone(games: int) -> tuple[str, dict]:
    d = client.post("/api/devices", json={"platform": "android", "model": "rotation"}).json()
    with Session(engine) as db:
        for i in range(games):
            kind = ("tilt-ball", "sword", "rune")[i % 3]
            db.add(GameResult(device_id=d["device_id"], kind=kind, human_score=0.9, verdict="human", signals={}))
        db.commit()
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}


def test_default_rotation_has_every_game_with_a_scorer(monkeypatch):
    monkeypatch.delenv("OROBOROS_KINDS", raising=False)
    assert rotation() == ["tilt-ball", "sword", "rune", "light", "zone"]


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


def test_tutorial_ignores_oroboros_kinds_then_the_rotation_takes_over(monkeypatch):
    monkeypatch.setenv("OROBOROS_KINDS", "light")
    with Session(engine) as db:
        got = []
        for played in range(5):
            device_id, _ = _phone(played)
            got.append(next_kind(db, db.get(Device, device_id)))
    assert got == ["tilt-ball", "sword", "rune", "light", "light"]
    device_id, auth = _phone(1)
    assert client.get("/api/devices/me/onboarding", headers=auth).json()["next_kind"] == "sword"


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
    monkeypatch.delenv("OROBOROS_KINDS", raising=False)
    # tutorial done + 1 game; 4 % 5 → the 5th game of the default rotation = zone
    assert _session_game(4, "zone", lambda seed: sim_zone.simulate(seed, "human", rng_seed=2)) == "allowed"
    assert _session_game(4, "zone", lambda seed: sim_zone.simulate(seed, "bot")) == "tarpit"


def test_a_session_hands_out_the_light_check_and_verifies_it(monkeypatch):
    monkeypatch.delenv("OROBOROS_KINDS", raising=False)
    _, auth = _phone(3)  # tutorial done; 3 % 5 → the 4th game of the rotation = light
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
