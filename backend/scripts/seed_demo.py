"""Demo data: three humans with a week of life who met each other, a bot, a phone farm and a brand-new phone.

    cd backend && .venv/bin/python -m scripts.seed_demo                 # seeded devices only
    cd backend && .venv/bin/python -m scripts.seed_demo --device d_xxx  # demo phone becomes "Edy"
    cd backend && .venv/bin/python -m scripts.seed_demo --reset [--device d_xxx]   # = make reset-demo

Safe to re-run: seeded devices (ids `d_seed_*`) are wiped and recreated. Uses the same DB as the
backend (backend/data/oroboros.db, or OROBOROS_DB).
--reset wipes EVERYTHING first (after a backup next to the DB); only the --device phone survives, with
its id and token hash, so it stays logged in. Works while `make share` runs: tables are emptied in place
(deleting the file would leave the running server writing into the deleted file).
"""

import argparse
import random
import secrets
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path

from sqlalchemy import Engine
from sqlmodel import Session, SQLModel, col, delete, select

from app.auth import hash_token, new_token
from app.db import (
    BleContactRow,
    Device,
    GameResult,
    LocationDay,
    RotatingIdRow,
    VerifySession,
    DB_PATH,
    _add_missing_columns,
    engine,
    init_db,
    now,
    utc,
)
from app.trust.decide import band, decide
from app.trust.engine import trust_for

PREFIX = "d_seed_"
HUMANS = [
    ("edy", "Edy", 40),
    ("mihai", "Mihai", 25),
    ("ioana", "Ioana", 12),
]  # id, name, age in days


def _day(i: int) -> datetime:
    """Noon UTC, i days ago."""
    return (now() - timedelta(days=i)).replace(hour=12, minute=0, second=0, microsecond=0)


def wipe(db: Session, device_ids: list[str]) -> None:
    for table in (BleContactRow, RotatingIdRow, LocationDay, GameResult, VerifySession):
        db.exec(delete(table).where(col(table.device_id).in_(device_ids)))
    db.exec(delete(Device).where(col(Device.id).in_(device_ids)))
    db.commit()


def make_device(db: Session, device_id: str, name: str, age: timedelta) -> Device:
    d = Device(
        id=device_id,
        token_hash=hash_token(new_token()),  # nobody needs this token; it is never shown
        platform="android",
        model=name,
        created_at=now() - age,
    )
    db.add(d)
    return d


def human_week(db: Session, device_id: str, rng: random.Random) -> list[str]:
    """7 days of routine, 8 human games, 3 good verifications. Returns one rotating id per day."""
    days = [_day(i).date().isoformat() for i in range(7)]
    db.exec(  # re-seeding a real phone: replace these days instead of clashing
        delete(LocationDay).where(
            LocationDay.device_id == device_id, col(LocationDay.day).in_(days)
        )
    )
    rotating = []
    steps_rng = random.Random(device_id + "-steps")  # own rng: doesn't shift the other seeded values
    for i, day in enumerate(days):
        db.add(
            LocationDay(
                device_id=device_id,
                day=day,
                samples=rng.randint(40, 60),
                places=rng.randint(3, 5),
                regularity=round(rng.uniform(0.72, 0.9), 2),
                moving_minutes=rng.randint(50, 130),
                night_home=True,
                mocked_samples=0,
                steps=steps_rng.randint(3000, 9000),
            )
        )
        rid = "r_" + secrets.token_hex(6)
        rotating.append(rid)
        db.add(
            RotatingIdRow(
                device_id=device_id, rotating_id=rid, valid_from=_day(i) - timedelta(hours=12)
            )
        )
    for i in range(8):
        score = round(rng.uniform(0.78, 0.93), 3)
        db.add(
            GameResult(
                device_id=device_id,
                kind="tilt-ball" if i % 2 else "sword",
                human_score=score,
                verdict="human",
                signals={"reaction_ms": round(rng.gauss(290, 40)), "reaction_cv": 0.3},
                created_at=now() - timedelta(hours=20 * (8 - i)),
            )
        )
    for i in (5, 3, 1):
        t = _day(i) + timedelta(hours=rng.randint(-3, 6))
        db.add(
            VerifySession(
                id="s_" + secrets.token_urlsafe(9),
                site="lumen-bank",
                action=rng.choice(["login", "transfer"]),
                amount=rng.choice([None, 120.0, 500.0]),
                status="allowed",
                device_id=device_id,
                decision="allow",
                created_at=t,
                expires_at=t + timedelta(minutes=2),
            )
        )
    return rotating


def meet(
    db: Session,
    a: str,
    b: str,
    rid_a: list[str],
    rid_b: list[str],
    days: list[int],
    rng: random.Random,
) -> None:
    """Both phones see each other (reciprocal BLE), a few minutes apart."""
    for i in days:
        t = _day(i) + timedelta(minutes=rng.randint(-180, 300))
        db.add(BleContactRow(device_id=a, peer_id=rid_b[i], seen_at=t, rssi=rng.randint(-75, -50)))
        db.add(
            BleContactRow(
                device_id=b,
                peer_id=rid_a[i],
                seen_at=t + timedelta(minutes=rng.randint(1, 8)),
                rssi=rng.randint(-75, -50),
            )
        )


def seed(db: Session, demo_device: str | None = None) -> dict[str, str]:
    """Returns {name: device_id}."""
    rng = random.Random(7)
    wipe(db, list(db.exec(select(Device.id).where(col(Device.id).startswith(PREFIX))).all()))

    ids: dict[str, str] = {}
    rids: dict[str, list[str]] = {}
    for key, name, age in HUMANS:
        if key == "edy" and demo_device:
            phone = db.get(Device, demo_device)
            if phone is None:
                raise SystemExit(f"no device {demo_device} (register the phone first)")
            if now() - utc(phone.created_at) < timedelta(days=age):
                phone.created_at = now() - timedelta(
                    days=age
                )  # the demo phone "has been Edy's" for a while
            phone.model = name  # /judge labels by model -> shows "Edy"; id + token unchanged (app stays logged in)
            db.add(phone)
            ids[name] = demo_device
        else:
            ids[name] = make_device(db, PREFIX + key, name, timedelta(days=age)).id
        rids[name] = human_week(db, ids[name], rng)

    meet(db, ids["Edy"], ids["Mihai"], rids["Edy"], rids["Mihai"], [0, 1, 2, 4, 5], rng)
    meet(db, ids["Edy"], ids["Ioana"], rids["Edy"], rids["Ioana"], [1, 3, 6], rng)
    meet(db, ids["Mihai"], ids["Ioana"], rids["Mihai"], rids["Ioana"], [0, 2, 4], rng)

    # Emulator bot: fresh, mocked GPS that is "too regular", bot verdicts with env flags,
    # and it claims to have seen Edy (one-sided — Edy's phone never saw it).
    bot = make_device(db, PREFIX + "bot", "Emulator bot", timedelta(hours=2)).id
    ids["Emulator bot"] = bot
    for i in range(2):
        db.add(
            LocationDay(
                device_id=bot,
                day=_day(i).date().isoformat(),
                samples=96,
                places=1,
                regularity=1.0,
                moving_minutes=0,
                night_home=False,
                mocked_samples=96,
                steps=0,  # an emulator doesn't walk
            )
        )
    for i in range(3):
        db.add(
            GameResult(
                device_id=bot,
                kind="tilt-ball",
                human_score=round(0.06 + 0.03 * i, 2),
                verdict="bot",
                signals={"env_flags": 2.0, "reaction_cv": 0.02},
                created_at=now() - timedelta(minutes=90 - 30 * i),
            )
        )
    t = now() - timedelta(minutes=20)
    db.add(
        VerifySession(
            id="s_" + secrets.token_urlsafe(9),
            site="lumen-bank",
            action="transfer",
            amount=4999.0,
            status="tarpit",
            device_id=bot,
            decision="challenge",
            challenge_kind="tilt-ball",
            created_at=t,
            expires_at=t + timedelta(minutes=2),
        )
    )
    db.add(RotatingIdRow(device_id=bot, rotating_id="r_" + secrets.token_hex(6), valid_from=t))
    db.add(BleContactRow(device_id=bot, peer_id=rids["Edy"][0], seen_at=t, rssi=-40))

    # Phone farm: 3 phones registered within one hour, playing decent games, that only ever "meet"
    # each other -> people part flagged "suspicious" (x0.3), so they never reach allow.
    farm = [
        make_device(db, f"{PREFIX}farm{n}", f"Farm phone {n}", timedelta(hours=3, minutes=10 * n)).id
        for n in (1, 2, 3)
    ]
    farm_rids = {}
    for n, fid in enumerate(farm):
        ids[f"Farm phone {n + 1}"] = fid
        farm_rids[fid] = "r_" + secrets.token_hex(6)
        db.add(RotatingIdRow(device_id=fid, rotating_id=farm_rids[fid], valid_from=now() - timedelta(hours=2)))
        for i in range(4):
            db.add(
                GameResult(
                    device_id=fid,
                    kind="tilt-ball" if i % 2 else "sword",
                    human_score=round(rng.uniform(0.7, 0.8), 3),
                    verdict="human",
                    signals={"reaction_ms": 300, "reaction_cv": 0.25},
                    created_at=now() - timedelta(minutes=150 - 30 * i),
                )
            )
    for a in farm:
        for b in farm:
            if a != b:
                t = now() - timedelta(minutes=rng.randint(20, 40))
                db.add(BleContactRow(device_id=a, peer_id=farm_rids[b], seen_at=t, rssi=-45))

    ids["New phone"] = make_device(db, PREFIX + "new", "New phone", timedelta(0)).id
    db.commit()
    return ids


def reset(eng: Engine, db_path: Path, keep_device: str | None = None) -> Path:
    """Back up the DB, empty every table in place, put `keep_device` back (same id + token hash).
    Returns the backup path. Caller seeds afterwards."""
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    backup = db_path.with_name(f"{db_path.stem}-{stamp}.db.bak")
    src, dst = sqlite3.connect(db_path), sqlite3.connect(backup)
    with dst:
        src.backup(dst)  # consistent copy even while the server writes
    src.close()
    dst.close()

    kept = None
    if keep_device:
        with Session(eng) as db:
            d = db.get(Device, keep_device)
            if d is None:
                raise SystemExit(f"no device {keep_device} in the DB (register the phone first)")
            kept = d.model_dump()
    SQLModel.metadata.drop_all(eng)
    SQLModel.metadata.create_all(eng)
    _add_missing_columns(eng)
    if kept:
        with Session(eng) as db:
            db.add(Device(**kept))
            db.commit()
    return backup


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--device", help="existing device id (the demo phone) that gets Edy's history")
    p.add_argument("--reset", action="store_true", help="wipe the whole DB first (backup kept)")
    args = p.parse_args()
    init_db()
    if args.reset:
        backup = reset(engine, DB_PATH, args.device)
        print(f"backup: {backup}\nwiped {DB_PATH}" + (f", kept {args.device}" if args.device else ""))
    with Session(engine) as db:
        ids = seed(db, args.device)
        print(f"{'name':14s} {'device_id':18s} {'trust':>5s}  {'band':9s} decision at next claim")
        for name, device_id in ids.items():
            d = db.get(Device, device_id)
            trust, _ = trust_for(db, d)
            decision, kind = decide(db, d)
            extra = f" ({kind})" if kind else ""
            print(f"{name:14s} {device_id:18s} {trust:5d}  {band(trust):9s} {decision}{extra}")
    print(
        "\nJudge: https://oroboros.taila0b243.ts.net/judge  (local: http://localhost:8000/judge)\n"
        "Expected: Edy (demo phone with --device) allow at EUR 500 (20% spot-check -> game), "
        "EUR 1500 -> challenge · New phone -> challenge (tutorial) · Emulator bot -> tarpit · "
        "Farm phones -> people 'suspicious', not allow"
    )


if __name__ == "__main__":
    sys.exit(main())
