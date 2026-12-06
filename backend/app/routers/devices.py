import hashlib
import hmac
import os
import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends
from sqlmodel import Session, select

from ..auth import current_device, hash_token, new_token
from ..db import Device, get_db, now
from ..models import DeviceCreate, DeviceCreated, Onboarding, PeopleMet
from ..trust.decide import tutorial_kind
from ..trust.engine import ONBOARDING_GAMES, games_played, met_in_person

router = APIRouter(prefix="/api", tags=["devices"])


HARDWARE_SECRET = os.environ.get("OROBOROS_HARDWARE_SECRET", "dev-only-hardware-secret")


def hardware_hash(hardware_id: str) -> str:
    """Hashed again on the server (keyed), so the DB never holds what the phone sends."""
    return hmac.new(HARDWARE_SECRET.encode(), hardware_id.encode(), hashlib.sha256).hexdigest()


@router.post("/devices", response_model=DeviceCreated)
def register_device(req: DeviceCreate, db: Session = Depends(get_db)) -> DeviceCreated:
    token = new_token()
    hw = hardware_hash(req.hardware_id) if req.hardware_id else None
    known = hw and db.exec(select(Device).where(Device.hardware_hash == hw)).first()
    if known:
        # reinstall of the same phone: keep device_id + history, rotate the token (old one -> 401).
        # One hardware_id = one device, so a farm can't mint fresh devices from one phone.
        known.token_hash = hash_token(token)
        db.add(known)
        db.commit()
        return DeviceCreated(device_id=known.id, device_token=token, relinked=True)
    device = Device(
        id="d_" + secrets.token_urlsafe(9),
        token_hash=hash_token(token),
        platform=req.platform,
        model=req.model,
        hardware_hash=hw,
    )
    db.add(device)
    db.commit()
    return DeviceCreated(device_id=device.id, device_token=token)  # token is shown only here


@router.get("/devices/me/onboarding", response_model=Onboarding)
def onboarding(
    device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> Onboarding:
    """Tutorial progress for the app (3 games). Shows progress only, never the trust score."""
    played = games_played(db, device)
    done = played >= ONBOARDING_GAMES
    return Onboarding(
        games_done=min(played, ONBOARDING_GAMES),
        games_needed=ONBOARDING_GAMES,
        done=done,
        next_kind=None if done else tutorial_kind(db, device),
    )


@router.get("/devices/me/people", response_model=PeopleMet)
def people_met(device: Device = Depends(current_device), db: Session = Depends(get_db)) -> PeopleMet:
    """How many different people this phone met in person (24 h / 7 days), counted like the trust
    engine (the app's own BLE count is per rotating id). Counts only, never the score or who."""
    t = now()
    return PeopleMet(
        met_24h=len(met_in_person(db, device, t - timedelta(hours=24))),
        met_7d=len(met_in_person(db, device, t - timedelta(days=7))),
    )

