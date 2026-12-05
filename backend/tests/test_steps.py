"""Pedometer steps in the location summary: optional, stored, a small bonus in `routine`."""

from datetime import timedelta

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, text
from sqlmodel import Session, SQLModel, select

from app.db import LocationDay, _add_missing_columns, engine, now
from app.main import app
from app.trust.engine import _routine
from app.db import Device

client = TestClient(app)

BASE = {"samples": 40, "places": 3, "regularity": 0.8, "moving_minutes": 95,
        "night_home": True, "mocked_samples": 0}


def register():
    d = client.post("/api/devices", json={"platform": "android", "model": "Pixel 7"}).json()
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}


def day(i: int) -> str:
    return (now().date() - timedelta(days=i)).isoformat()  # same clock as the engine (UTC)


def send(headers, i, **extra):
    r = client.post("/api/signals/location", json={"day": day(i), **BASE, **extra}, headers=headers)
    assert r.status_code == 200, r.text
    return r


def stored(device_id):
    with Session(engine) as db:
        return {d.day: d.steps for d in db.exec(
            select(LocationDay).where(LocationDay.device_id == device_id)).all()}


def routine(device_id):
    with Session(engine) as db:
        return _routine(db, db.get(Device, device_id))


def test_old_payload_without_steps_still_works():
    dev, h = register()
    send(h, 0)
    assert stored(dev) == {day(0): None}
    value, reason = routine(dev)
    assert "steps" not in reason


def test_steps_are_stored_and_validated():
    dev, h = register()
    send(h, 0, steps=6200)
    send(h, 1, steps=None)
    assert stored(dev) == {day(0): 6200, day(1): None}
    bad = client.post("/api/signals/location", json={"day": day(2), **BASE, "steps": -1}, headers=h)
    assert bad.status_code == 422


def test_routine_slightly_higher_with_steps_and_old_days_are_not_penalised():
    plain, h1 = register()
    walker, h2 = register()
    for i in range(5):
        send(h1, i)
        send(h2, i, steps=6000 + 100 * i if i < 3 else None)  # 2 days from an old app build
    v_plain, _ = routine(plain)
    v_walk, reason = routine(walker)
    assert v_walk > v_plain  # 0.8 * old + 0.2 * 1.0 (all >= 5000)
    assert abs(v_walk - (0.8 * v_plain + 0.2)) < 1e-9
    assert "~6100 steps/day" in reason


def test_migration_adds_steps_to_an_old_db_and_keeps_rows(tmp_path):
    old = create_engine(f"sqlite:///{tmp_path / 'old.db'}")
    SQLModel.metadata.create_all(old)
    with old.begin() as c:  # make it look like a DB from before `steps` existed
        c.execute(text("ALTER TABLE location_days DROP COLUMN steps"))
        c.execute(text("INSERT INTO devices (id, token_hash, platform, model, created_at) "
                       "VALUES ('d_old', 'x', 'android', 'A56', '2026-12-05 10:00:00')"))
        c.execute(text("INSERT INTO location_days (device_id, day, samples, places, regularity, "
                       "moving_minutes, night_home, mocked_samples, created_at) "
                       "VALUES ('d_old', '2026-12-05', 40, 3, 0.8, 95, 1, 0, '2026-12-05 10:00:00')"))
    assert "steps" not in {c["name"] for c in inspect(old).get_columns("location_days")}

    _add_missing_columns(old)
    _add_missing_columns(old)  # idempotent (runs at every startup)

    assert "steps" in {c["name"] for c in inspect(old).get_columns("location_days")}
    with old.begin() as c:
        assert c.execute(text("SELECT day, steps FROM location_days")).all() == [("2026-12-05", None)]
