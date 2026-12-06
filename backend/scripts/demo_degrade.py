"""Demo tool: give one device ONE real risk signal the trust engine already knows — mocked GPS today.

    cd backend && .venv/bin/python -m scripts.demo_degrade --device d_xxx            # = make demo-degrade DEVICE=d_xxx
    cd backend && .venv/bin/python -m scripts.demo_degrade --device d_xxx --restore  # = make demo-restore DEVICE=d_xxx

Laptop only, on the same DB as the backend (backend/data/oroboros.db, or OROBOROS_DB) — like seed_demo.
No API endpoint: nothing the app or a site can call. Today's location_days row of the device is replaced
by one with `mocked_samples` > 0 (other fields kept from today's row, or a normal day if there was none).
The engine then applies its existing rules: `env` part 0 + the ×0.3 "mocked GPS" penalty. No engine change.
Expected on the demo phone seeded as Edy: allow → step_up (game + biometric). Not a sure bot (no bot
game), so never tarpit. Undo: --restore (mocked_samples = 0 on every location_days row of that device
only; nothing else changes) — or make reset-demo DEVICE=d_xxx for a whole fresh demo DB.
"""

import argparse
import sys

from sqlmodel import Session, delete, select

from app.db import Device, LocationDay, engine, init_db
from app.trust.decide import band, decide
from app.trust.engine import trust_for
from scripts.seed_demo import _day

MOCKED_SHARE = 0.4  # part of today's samples that came from a mock-location app


def degrade(db: Session, device_id: str) -> LocationDay:
    """Replace today's location_days row of the device with one that has mocked samples."""
    day = _day(0).date().isoformat()
    old = db.exec(
        select(LocationDay).where(
            LocationDay.device_id == device_id, LocationDay.day == day
        )
    ).first()
    base = dict(
        samples=48, places=4, regularity=0.8, moving_minutes=90, night_home=True, steps=6000
    )
    if old is not None:
        base = {k: getattr(old, k) for k in base}
        base["samples"] = max(base["samples"], 10)
    db.exec(delete(LocationDay).where(LocationDay.device_id == device_id, LocationDay.day == day))
    row = LocationDay(
        device_id=device_id,
        day=day,
        mocked_samples=max(1, round(base["samples"] * MOCKED_SHARE)),
        **base,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def restore(db: Session, device_id: str) -> int:
    """Undo: mocked_samples = 0 on every location_days row of this device only. → rows changed."""
    rows = db.exec(
        select(LocationDay).where(LocationDay.device_id == device_id, LocationDay.mocked_samples > 0)
    ).all()
    for r in rows:
        r.mocked_samples = 0
        db.add(r)
    db.commit()
    return len(rows)


def report(db: Session, device: Device, title: str) -> str:
    trust, parts = trust_for(db, device)
    decision, kind = decide(
        db, device
    )  # EUR 500: below the EUR 1000 rule; the 20% spot-check is not applied here
    print(
        f"\n{title}: trust {trust} ({band(trust)}) · next claim, EUR 500 → {decision}"
        + (f" ({kind})" if kind else "")
    )
    for name, (value, reason) in parts.items():
        print(f"  {name:12s} {value:4.2f}  {reason}")
    return decision


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument(
        "--device", required=True, help="device id, e.g. the demo phone (d_xxx) or d_seed_edy"
    )
    p.add_argument("--restore", action="store_true", help="undo: mocked_samples = 0 on this device's days")
    args = p.parse_args()
    init_db()
    with Session(engine) as db:
        device = db.get(Device, args.device)
        if device is None:
            sys.exit(f"no device {args.device} in this DB")
        report(db, device, "before")
        if args.restore:
            n = restore(db, device.id)
            print(f"\nlocation_days: mocked_samples = 0 on {n} day(s) of {device.id}")
        else:
            row = degrade(db, device.id)
            print(
                f"\nlocation_days {row.day}: {row.samples} samples, {row.mocked_samples} mocked (mock-location app)"
            )
        report(db, device, "after")
    if not args.restore:
        print(f"\nundo: make demo-restore DEVICE={args.device}  (or make reset-demo DEVICE={args.device})")


if __name__ == "__main__":
    main()
