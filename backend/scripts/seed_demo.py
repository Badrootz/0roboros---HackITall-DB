"""Demo data: three humans with a week of life who met each other, a bot, and a brand-new phone.

    cd backend && .venv/bin/python -m scripts.seed_demo                 # seeded devices only
    cd backend && .venv/bin/python -m scripts.seed_demo --device d_xxx  # demo phone becomes "Ana"

Safe to re-run: seeded devices (ids `d_seed_*`) are wiped and recreated. Uses the same DB as the
backend (backend/data/oroboros.db, or OROBOROS_DB).
"""

import argparse
import random
import secrets
import sys
from datetime import datetime, timedelta

from sqlmodel import Session, col, delete, select

from app.auth import hash_token, new_token
from app.db import (
    BleContactRow,
    Device,
    GameResult,
    LocationDay,
    RotatingIdRow,
    VerifySession,
    engine,
    init_db,
    now,
    utc,
)
from app.trust.decide import band, decide
from app.trust.engine import trust_for

PREFIX = "d_seed_"
HUMANS = [
    ("ana", "Ana", 40),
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
        if key == "ana" and demo_device:
            phone = db.get(Device, demo_device)
            if phone is None:
                raise SystemExit(f"no device {demo_device} (register the phone first)")
            if now() - utc(phone.created_at) < timedelta(days=age):
                phone.created_at = now() - timedelta(
                    days=age
                )  # the demo phone "has been Ana's" for a while
                db.add(phone)
            ids[name] = demo_device
        else:
            ids[name] = make_device(db, PREFIX + key, name, timedelta(days=age)).id
        rids[name] = human_week(db, ids[name], rng)

    meet(db, ids["Ana"], ids["Mihai"], rids["Ana"], rids["Mihai"], [0, 1, 2, 4, 5], rng)
    meet(db, ids["Ana"], ids["Ioana"], rids["Ana"], rids["Ioana"], [1, 3, 6], rng)
    meet(db, ids["Mihai"], ids["Ioana"], rids["Mihai"], rids["Ioana"], [0, 2, 4], rng)

    # Emulator bot: fresh, mocked GPS that is "too regular", bot verdicts with env flags,
    # and it claims to have seen Ana (one-sided — Ana's phone never saw it).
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
    db.add(BleContactRow(device_id=bot, peer_id=rids["Ana"][0], seen_at=t, rssi=-40))

    ids["New phone"] = make_device(db, PREFIX + "new", "New phone", timedelta(0)).id
    db.commit()
    return ids


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--device", help="existing device id (the demo phone) that gets Ana's history")
    args = p.parse_args()
    init_db()
    with Session(engine) as db:
        ids = seed(db, args.device)
        print(f"{'name':14s} {'device_id':18s} {'trust':>5s}  {'band':9s} decision at next claim")
        for name, device_id in ids.items():
            d = db.get(Device, device_id)
            trust, _ = trust_for(db, d)
            decision, kind = decide(db, d)
            extra = f" ({kind})" if kind else ""
            print(f"{name:14s} {device_id:18s} {trust:5d}  {band(trust):9s} {decision}{extra}")


if __name__ == "__main__":
    sys.exit(main())
