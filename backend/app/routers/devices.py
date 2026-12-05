import secrets

from fastapi import APIRouter, Depends
from sqlmodel import Session

from ..auth import hash_token, new_token
from ..db import Device, get_db
from ..models import DeviceCreate, DeviceCreated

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
