"""Q19 (make reset-demo) + Q9 "done when": the demo cases, checked against seed() on a reset DB."""

from datetime import timedelta

from sqlalchemy import create_engine
from sqlmodel import Session, SQLModel, select

from app.auth import hash_token
from app.db import Device, GameResult, VerifySession, _add_missing_columns, now
from app.trust.decide import decide, spot_check
from app.trust.engine import trust_for
from scripts.seed_demo import reset, seed


def _fresh(tmp_path):
    path = tmp_path / "oroboros.db"
    eng = create_engine(f"sqlite:///{path}")
    SQLModel.metadata.create_all(eng)
    _add_missing_columns(eng)
    return eng, path


def _session(device_id: str, amount: float, want_spot: bool = False) -> VerifySession:
    """A session id the 20% spot-check does (or doesn't) pick — keeps the test deterministic."""
    i = 0
    while spot_check(f"s_q9_{i}") != want_spot:
        i += 1
    t = now()
    return VerifySession(id=f"s_q9_{i}", site="lumen-bank", action="transfer", amount=amount,
                         status="claimed", device_id=device_id, created_at=t,
                         expires_at=t + timedelta(minutes=2))


def test_reset_keeps_only_the_demo_phone_logged_in_and_backs_up(tmp_path):
    eng, path = _fresh(tmp_path)
    with Session(eng) as db:
        db.add(Device(id="d_phone", token_hash=hash_token("phone-token"), platform="android", model="A56"))
        db.add(Device(id="d_stranger", token_hash=hash_token("x"), platform="android", model="x"))
        db.add(GameResult(device_id="d_stranger", kind="sword", human_score=0.9, verdict="human", signals={}))
        db.commit()

    backup = reset(eng, path, keep_device="d_phone")

    assert backup.exists() and backup.name.startswith("oroboros-") and backup.suffix == ".bak"
    with Session(eng) as db:
        assert [d.id for d in db.exec(select(Device)).all()] == ["d_phone"]
        assert db.get(Device, "d_phone").token_hash == hash_token("phone-token")  # stays logged in
        assert db.exec(select(GameResult)).all() == []
    old = create_engine(f"sqlite:///{backup}")
    with Session(old) as db:  # nothing lost: the backup has the old data
        assert {d.id for d in db.exec(select(Device)).all()} == {"d_phone", "d_stranger"}


def test_q9_demo_cases_after_reset(tmp_path):
    eng, path = _fresh(tmp_path)
    with Session(eng) as db:
        db.add(Device(id="d_phone", token_hash=hash_token("phone-token"), platform="android", model="A56"))
        db.commit()
    reset(eng, path, keep_device="d_phone")

    with Session(eng) as db:
        ids = seed(db, demo_device="d_phone")
        dev = lambda name: db.get(Device, ids[name])  # noqa: E731

        # demo phone = Edy: allow at EUR 500, a game at EUR 1500
        phone = db.get(Device, "d_phone")
        assert ids["Edy"] == "d_phone"
        assert phone.model == "Edy"  # /judge label (was the phone model "A56")
        assert phone.token_hash == hash_token("phone-token")  # still logged in
        assert decide(db, phone, _session("d_phone", 500))[0] == "allow"
        big, kind = decide(db, phone, _session("d_phone", 1500))
        assert big == "challenge" and kind
        # the 20% spot-check turns a normal allow into a game too (explains a surprise game at rehearsal)
        assert decide(db, phone, _session("d_phone", 500, want_spot=True))[0] == "challenge"

        new, kind = decide(db, dev("New phone"))
        assert new == "challenge" and kind  # tutorial game, not a tarpit
        assert decide(db, dev("Emulator bot"))[0] == "tarpit"

        for n in (1, 2, 3):
            farm = dev(f"Farm phone {n}")
            trust, parts = trust_for(db, farm)
            assert "suspicious" in parts["people"][1]
            assert decide(db, farm)[0] != "allow"
