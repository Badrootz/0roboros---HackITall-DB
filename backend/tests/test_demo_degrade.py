"""make demo-degrade: mocked GPS today turns the seeded Edy from allow into step_up — directly and
through the real claim endpoint (EUR 500, the 20% spot-check forced off). No engine change."""

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.auth import hash_token
from app.db import Device, LocationDay, engine
from app.main import app
from app.trust.decide import decide
from scripts.demo_degrade import degrade
from scripts.seed_demo import _day, seed

client = TestClient(app)
TODAY = _day(0).date().isoformat()


def _claim(auth) -> dict:
    sid = client.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 500}).json()[
        "session_id"
    ]
    return client.post(f"/api/sessions/{sid}/claim", headers=auth).json()


def test_mocked_gps_today_turns_edy_from_allow_into_step_up(monkeypatch):
    monkeypatch.setattr("app.trust.decide.spot_check", lambda session_id: False)
    with Session(engine) as db:
        seed(db)
        edy = db.get(Device, "d_seed_edy")
        edy.token_hash = hash_token("edy-token")
        db.add(edy)
        db.commit()
        assert decide(db, edy) == ("allow", None)
    auth = {"Authorization": "Bearer edy-token"}
    assert _claim(auth) == {"decision": "allow", "challenge_kind": None}

    with Session(engine) as db:
        before = db.exec(select(LocationDay).where(LocationDay.device_id == "d_seed_edy", LocationDay.day == TODAY)).one()
        kept = (before.samples, before.places, before.regularity, before.steps)
        degrade(db, "d_seed_edy")
        rows = db.exec(select(LocationDay).where(LocationDay.device_id == "d_seed_edy", LocationDay.day == TODAY)).all()
        assert len(rows) == 1 and rows[0].mocked_samples > 0  # today's row replaced, not added
        assert (rows[0].samples, rows[0].places, rows[0].regularity, rows[0].steps) == kept
        decision, kind = decide(db, db.get(Device, "d_seed_edy"))
        assert decision == "step_up" and kind in ("tilt-ball", "sword")
    claim = _claim(auth)
    assert claim["decision"] == "step_up" and claim["challenge_kind"] in ("tilt-ball", "sword")
