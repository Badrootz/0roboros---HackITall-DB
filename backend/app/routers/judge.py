"""Judge dashboard data (demo only). The ONLY place the trust score is exposed."""

from fastapi import APIRouter, Depends
from sqlmodel import Session, col, select

from ..db import Device, VerifySession, get_db, utc
from ..models import JudgeDevice, JudgeSession, TrustPart
from ..trust.decide import decide
from ..trust.engine import trust_for
from .sessions import SHOWN_AS

router = APIRouter(prefix="/api/judge", tags=["judge"])


@router.get("/devices", response_model=list[JudgeDevice])
def devices(db: Session = Depends(get_db)) -> list[JudgeDevice]:
    out = []
    for d in db.exec(select(Device).order_by(col(Device.created_at).desc())).all():
        trust, parts = trust_for(db, d)
        decision, _ = decide(db, d)
        sessions = db.exec(
            select(VerifySession)
            .where(VerifySession.device_id == d.id)
            .order_by(col(VerifySession.created_at).desc())
        ).all()
        out.append(
            JudgeDevice(
                device_id=d.id,
                label=d.model or d.id,
                trust=trust,
                decision=decision,
                parts={k: TrustPart(value=round(v, 2), reason=r) for k, (v, r) in parts.items()},
                sessions=[
                    JudgeSession(
                        session_id=s.id,
                        site=s.site,
                        action=s.action,
                        status=s.status,
                        shown_as=SHOWN_AS[s.status],
                        created_at=utc(s.created_at),
                    )
                    for s in sessions
                ],
            )
        )
    return out
