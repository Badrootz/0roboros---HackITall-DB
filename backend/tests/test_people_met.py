"""GET /api/devices/me/people: different people met in person, counted like the trust engine
(rotating ids -> devices, both phones saw each other, each device once)."""

from datetime import timedelta

from fastapi.testclient import TestClient
from sqlmodel import Session

from app.db import BleContactRow, RotatingIdRow, engine, now
from app.main import app

client = TestClient(app)


def _phone() -> tuple[str, dict, list[str]]:
    d = client.post("/api/devices", json={"platform": "android", "model": "t"}).json()
    rids = []
    with Session(engine) as db:
        for i in range(4):  # a new rotating id every 15 min
            rid = f"r_{d['device_id']}_{i}"
            db.add(RotatingIdRow(device_id=d["device_id"], rotating_id=rid, valid_from=now() - timedelta(days=8)))
            rids.append(rid)
        db.commit()
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}, rids


def _saw(who: str, rid: str, minutes_ago: float) -> None:
    with Session(engine) as db:
        db.add(BleContactRow(device_id=who, peer_id=rid, seen_at=now() - timedelta(minutes=minutes_ago), rssi=-60))
        db.commit()


def test_counts_people_not_rotating_ids():
    me, auth, my_rids = _phone()
    friend, _, friend_rids = _phone()
    old_friend, _, old_rids = _phone()
    stranger, _, stranger_rids = _phone()
    assert client.get("/api/devices/me/people", headers=auth).json() == {"met_24h": 0, "met_7d": 0}

    for i, rid in enumerate(friend_rids):  # an hour next to one friend: 4 rotating ids, both ways
        _saw(me, rid, 60 - 15 * i)
        _saw(friend, my_rids[i], 60 - 15 * i)
    _saw(me, old_rids[0], 3 * 24 * 60)  # 3 days ago, both ways
    _saw(old_friend, my_rids[0], 3 * 24 * 60 + 10)
    _saw(me, stranger_rids[0], 30)  # only I saw them: not counted
    _saw(me, "r_unknown", 20)  # nobody registered this id

    assert client.get("/api/devices/me/people", headers=auth).json() == {"met_24h": 1, "met_7d": 2}


def test_needs_the_device_token():
    assert client.get("/api/devices/me/people").status_code == 401
