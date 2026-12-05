"""Device auth: `Authorization: Bearer <device_token>`. Only the sha256 of the token is stored."""

import hashlib
import secrets

from fastapi import Depends, Header, HTTPException
from sqlmodel import Session, select

from .db import Device, get_db


def new_token() -> str:
    return secrets.token_urlsafe(32)


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _lookup(authorization: str | None, db: Session) -> Device | None:
    if authorization is None:
        return None
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "expected Authorization: Bearer <device_token>")
    device = db.exec(select(Device).where(Device.token_hash == hash_token(token.strip()))).first()
    if device is None:
        raise HTTPException(401, "unknown device token")
    return device


def current_device(
    authorization: str | None = Header(default=None), db: Session = Depends(get_db)
) -> Device:
    """Required device: 401 if the header is missing or the token is unknown."""
    device = _lookup(authorization, db)
    if device is None:
        raise HTTPException(401, "missing Authorization: Bearer <device_token>")
    return device


def optional_device(
    authorization: str | None = Header(default=None), db: Session = Depends(get_db)
) -> Device | None:
    """No header → None (old web demo). A header with a bad token is still a 401."""
    return _lookup(authorization, db)
