"""QR verification sessions: pending → claimed → allowed | denied | tarpit (docs/API.md).

Nothing a bot can reach reveals a tarpit: the public status is only `shown_as`, claim never says
"tarpit" (a sure bot gets a decoy game), and responses take the same time (timing.even_timing).
The real status is for the site's server (/api/siteverify) and the demo judge only."""

import secrets
from datetime import timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from ..auth import current_device
from ..db import Device, VerifySession, get_db, now, utc
from ..models import ClaimResult, SessionCreate, SessionCreated, SessionStatus
from ..timing import even_timing
from ..trust.decide import decide, session_kind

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
        finish(s, "denied")  # nobody finished in time
        db.add(s)
        db.commit()
        db.refresh(s)
    return s


def finish(s: VerifySession, status: str) -> None:
    s.status = status
    s.decided_at = now()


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
    return SessionStatus(shown_as=SHOWN_AS[s.status])


@router.post("/sessions/{session_id}/claim", response_model=ClaimResult)
def claim_session(
    session_id: str, device: Device = Depends(current_device), db: Session = Depends(get_db)
) -> ClaimResult:
    with even_timing():
        s = load_session(db, session_id)
        if s.device_id is not None:
            raise HTTPException(409, "session already claimed")
        if s.status != "pending":
            raise HTTPException(410, "session expired")
        decision, kind = decide(db, device, s)
        if decision == "tarpit":
            # never say "tarpit": a sure bot plays a decoy game; the session ends as tarpit anyway
            decision, kind = "challenge", session_kind(db, device)
            s.decision = "tarpit"
        else:
            s.decision = decision
        s.device_id, s.challenge_kind = device.id, kind
        s.expires_at = now() + TTL  # fresh 2 min from the claim, so the game can't expire mid-play
        if decision == "allow":
            finish(s, "allowed")
        else:
            s.status = "claimed"  # challenge / step_up / decoy: decided at /api/verify
        db.add(s)
        db.commit()
        return ClaimResult(decision=decision, challenge_kind=kind)
