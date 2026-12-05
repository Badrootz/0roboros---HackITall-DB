"""QR verification sessions: pending → claimed → allowed | denied | tarpit (docs/API.md)."""

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from ..auth import current_device
from ..db import Device, VerifySession, get_db, now, utc
from ..models import ClaimResult, SessionCreate, SessionCreated, SessionStatus
from ..trust.decide import decide

router = APIRouter(prefix="/api", tags=["sessions"])

TTL = timedelta(minutes=2)
FINAL = {"allowed", "denied", "tarpit"}
# What the SITE may display. Tarpit looks like success on purpose.
SHOWN_AS = {
    "pending": "pending",
    "claimed": "pending",
    "allowed": "success",
    "tarpit": "success",
    "denied": "denied",
}


def load_session(db: Session, session_id: str) -> VerifySession:
    s = db.get(VerifySession, session_id)
    if s is None:
        raise HTTPException(404, "unknown session")
    if s.status not in FINAL and s.expires_at < now():
        s.status = "denied"  # nobody finished in time
        db.add(s)
        db.commit()
        db.refresh(s)
    return s


@router.post("/sessions", response_model=SessionCreated)
def create_session(req: SessionCreate, db: Session = Depends(get_db)) -> SessionCreated:
    s = VerifySession(
        id="s_" + secrets.token_urlsafe(9),
        site=req.site,
        action=req.action,
        amount=req.amount,
        expires_at=now() + TTL,
    )
    db.add(s)
    db.commit()
    return SessionCreated(
        session_id=s.id, qr_url=f"oroboros://verify/{s.id}", expires_at=utc(s.expires_at)
    )


@router.get("/sessions/{session_id}", response_model=SessionStatus)
def get_session(session_id: str, db: Session = Depends(get_db)) -> SessionStatus:
    s = load_session(db, session_id)
    return SessionStatus(status=s.status, shown_as=SHOWN_AS[s.status])


@router.post("/sessions/{session_id}/claim", response_model=ClaimResult)
def claim_session(
    session_id: str, device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> ClaimResult:
    s = load_session(db, session_id)
    if s.device_id is not None:
        raise HTTPException(409, "session already claimed")
    if s.status != "pending":
        raise HTTPException(410, "session expired")
    decision, kind = decide(db, device)
    s.device_id, s.decision, s.challenge_kind = device.id, decision, kind
    s.expires_at = now() + TTL  # fresh 2 min from the claim, so the game can't expire mid-play
    # allow / tarpit are decided right here; challenge / step_up wait for /api/verify.
    s.status = {"allow": "allowed", "tarpit": "tarpit"}.get(decision, "claimed")
    db.add(s)
    db.commit()
    return ClaimResult(decision=decision, challenge_kind=kind)
