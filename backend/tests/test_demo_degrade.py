"""make demo-degrade / demo-restore: mocked GPS today turns the seeded Edy from allow into step_up, and
restore brings back allow — directly and through the real claim endpoint (EUR 500, spot-check forced off)."""

from fastapi.testclient import TestClient
from sqlmodel import Session, select

from app.auth import hash_token
from app.db import Device, LocationDay, engine
from app.main import app
from app.trust.decide import decide
from scripts.demo_degrade import degrade, restore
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


def test_restore_brings_edy_back_to_allow_and_touches_only_that_device(monkeypatch):
    monkeypatch.setattr("app.trust.decide.spot_check", lambda session_id: False)
    with Session(engine) as db:
        seed(db)
        edy = db.get(Device, "d_seed_edy")
        edy.token_hash = hash_token("edy-token")
        db.add(edy)
        degrade(db, "d_seed_edy")
        degrade(db, "d_seed_mihai")  # another device stays degraded
        assert decide(db, db.get(Device, "d_seed_edy"))[0] == "step_up"
    auth = {"Authorization": "Bearer edy-token"}
    assert _claim(auth)["decision"] == "step_up"

    with Session(engine) as db:
        assert restore(db, "d_seed_edy") == 1
        mocked = lambda d: [r.mocked_samples for r in db.exec(select(LocationDay).where(LocationDay.device_id == d)).all()]  # noqa: E731
        assert set(mocked("d_seed_edy")) == {0} and len(mocked("d_seed_edy")) == 7  # rows kept, only the flag reset
        assert any(mocked("d_seed_mihai"))
        assert decide(db, db.get(Device, "d_seed_edy")) == ("allow", None)
    assert _claim(auth) == {"decision": "allow", "challenge_kind": None}
