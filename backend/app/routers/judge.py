"""Judge dashboard data (demo only). The ONLY place the trust score is exposed.

Step 2: trust = mean game human_score × 100. The real trust engine comes in step 3.
"""

from fastapi import APIRouter, Depends
from sqlmodel import Session, col, func, select

from ..db import BleContactRow, Device, GameResult, LocationDay, VerifySession, get_db, utc
from ..models import JudgeDevice, JudgeSession, TrustPart
from ..trust.decide import decide
from .sessions import SHOWN_AS

router = APIRouter(prefix="/api/judge", tags=["judge"])


@router.get("/devices", response_model=list[JudgeDevice])
def devices(db: Session = Depends(get_db)) -> list[JudgeDevice]:
    out = []
    for d in db.exec(select(Device).order_by(col(Device.created_at).desc())).all():
        games = db.exec(
            select(GameResult)
            .where(GameResult.device_id == d.id)
            .order_by(col(GameResult.created_at))
        ).all()
        mean = sum(g.human_score for g in games) / len(games) if games else 0.0
        days = db.exec(select(func.count()).where(LocationDay.device_id == d.id)).one()
        peers = db.exec(
            select(func.count(func.distinct(BleContactRow.peer_id))).where(
                BleContactRow.device_id == d.id
            )
        ).one()
        sessions = db.exec(
            select(VerifySession)
            .where(VerifySession.device_id == d.id)
            .order_by(col(VerifySession.created_at).desc())
        ).all()
        decision, _ = decide(db, d)
        out.append(
            JudgeDevice(
                device_id=d.id,
                label=f"{d.model or 'unknown'} ({d.platform})",
                trust=round(mean * 100),
                decision=decision,
                parts={
                    "games": TrustPart(
                        value=round(mean, 2),
                        reason=f"{len(games)} games, last verdict: {games[-1].verdict}"
                        if games
                        else "no games yet",
                    ),
                    "routine": TrustPart(value=0.0, reason=f"{days} days of location summaries"),
                    "people": TrustPart(value=0.0, reason=f"{peers} distinct devices met"),
                },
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
