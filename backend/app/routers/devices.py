import secrets

from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..auth import current_device, hash_token, new_token
from ..db import Device, get_db
from ..models import DeviceCreate, DeviceCreated, Onboarding
from ..trust.decide import next_kind
from ..trust.engine import ONBOARDING_GAMES, games_played

router = APIRouter(prefix="/api", tags=["devices"])


@router.post("/devices", response_model=DeviceCreated)
def register_device(req: DeviceCreate, db: Session = Depends(get_db)) -> DeviceCreated:
    token = new_token()
    device = Device(
        id="d_" + secrets.token_urlsafe(9),
        token_hash=hash_token(token),
        platform=req.platform,
        model=req.model,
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
        next_kind=None if done else next_kind(db, device),
    )
