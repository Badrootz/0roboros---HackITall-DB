"""Device signal summaries (never raw coordinates)."""

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from ..auth import current_device
from ..db import BleContactRow, Device, LocationDay, RotatingIdRow, get_db, utc
from ..models import Ack, BleContacts, LocationSummary, RotatingId

router = APIRouter(prefix="/api/signals", tags=["signals"])


@router.post("/location", response_model=Ack)
def location(
    req: LocationSummary, device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> Ack:
    # one row per device per day: a re-upload of the same day replaces it
    row = db.exec(
        select(LocationDay).where(LocationDay.device_id == device.id, LocationDay.day == req.day)
    ).first() or LocationDay(device_id=device.id, day=req.day, **req.model_dump(exclude={"day"}))
    for k, v in req.model_dump().items():
        setattr(row, k, v)
    db.add(row)
    db.commit()
    return Ack()


@router.post("/ble", response_model=Ack)
def ble(
    req: BleContacts, device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> Ack:
    for c in req.contacts:
        db.add(
            BleContactRow(
                device_id=device.id, peer_id=c.peer_id, seen_at=utc(c.seen_at), rssi=c.rssi
            )
        )
    db.commit()
    return Ack()


@router.post("/rotating-id", response_model=Ack)
def rotating_id(
    req: RotatingId, device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> Ack:
    db.add(
        RotatingIdRow(
            device_id=device.id, rotating_id=req.rotating_id, valid_from=utc(req.valid_from)
        )
    )
    db.commit()
    return Ack()
