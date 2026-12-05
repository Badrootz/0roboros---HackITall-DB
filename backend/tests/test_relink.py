"""Q18: re-link after reinstall via optional hardware_id."""

import hashlib
import secrets

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlalchemy.exc import IntegrityError
from sqlmodel import Session, SQLModel, select

from app.db import Device, LocationDay, _add_missing_columns, engine
from app.main import app

client = TestClient(app)


def hw() -> str:
    return hashlib.sha256(secrets.token_bytes(16)).hexdigest()  # like sha256(ANDROID_ID + salt)


def register(**extra):
    r = client.post("/api/devices", json={"platform": "android", "model": "A56", **extra})
    assert r.status_code == 200, r.text
    return r.json()


def auth(d):
    return {"Authorization": f"Bearer {d['device_token']}"}


def test_without_hardware_id_every_register_is_a_new_device():
    a, b = register(), register()
    assert a["device_id"] != b["device_id"]
    assert a["relinked"] is False and b["relinked"] is False


def test_reinstall_keeps_device_and_history_and_kills_old_token():
    h = hw()
    first = register(hardware_id=h)
    assert first["relinked"] is False
    day = {"day": "2026-12-05", "samples": 40, "places": 3, "regularity": 0.8,
           "moving_minutes": 95, "night_home": True, "mocked_samples": 0}
    assert client.post("/api/signals/location", json=day, headers=auth(first)).status_code == 200

    again = register(hardware_id=h)  # app reinstalled: SecureStore wiped, same phone
    assert again["relinked"] is True
    assert again["device_id"] == first["device_id"]
    assert again["device_token"] != first["device_token"]
    assert client.get("/api/devices/me/onboarding", headers=auth(first)).status_code == 401
    assert client.get("/api/devices/me/onboarding", headers=auth(again)).status_code == 200
    with Session(engine) as db:  # history still belongs to the device
        rows = db.exec(select(LocationDay).where(LocationDay.device_id == first["device_id"])).all()
        assert len(rows) == 1


def test_one_hardware_id_is_one_device_and_raw_id_is_not_stored():
    h = hw()
    ids = {register(hardware_id=h)["device_id"] for _ in range(4)}
    assert len(ids) == 1
    with Session(engine) as db:
        d = db.get(Device, ids.pop())
        assert d.hardware_hash and d.hardware_hash != h
        dupe = Device(id="d_dupe" + secrets.token_hex(3), token_hash=secrets.token_hex(8),
                      platform="android", model="x", hardware_hash=d.hardware_hash)
        db.add(dupe)
        try:
            db.commit()
            raise AssertionError("unique index missing")
        except IntegrityError:
            db.rollback()


def test_bad_hardware_id_is_rejected():
    assert client.post("/api/devices", json={"model": "x", "hardware_id": "short"}).status_code == 422


def test_migration_adds_hardware_hash_with_unique_index_to_an_old_db(tmp_path):
    old = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    SQLModel.metadata.create_all(old)
    with old.begin() as c:  # make it look like a DB from before hardware_hash existed
        c.execute(text("DROP INDEX ix_devices_hardware_hash"))
        c.execute(text("ALTER TABLE devices DROP COLUMN hardware_hash"))
        c.execute(text("INSERT INTO devices (id, token_hash, platform, model, created_at) "
                       "VALUES ('d_old', 'x', 'android', 'A56', '2026-12-05 10:00:00')"))
    _add_missing_columns(old)
    _add_missing_columns(old)  # idempotent
    insp = inspect(old)
    assert "hardware_hash" in {c["name"] for c in insp.get_columns("devices")}
    idx = {i["name"]: i for i in insp.get_indexes("devices")}
    assert idx["ix_devices_hardware_hash"]["unique"]
    with old.begin() as c:
        assert c.execute(text("SELECT id, hardware_hash FROM devices")).all() == [("d_old", None)]
