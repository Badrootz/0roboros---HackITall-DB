"""STUB: fixed demo data for the /judge dashboard. Never expose trust anywhere else."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter

from ..models import JudgeDevice, JudgeSession, TrustPart

router = APIRouter(prefix="/api/judge", tags=["judge"])


@router.get("/devices", response_model=list[JudgeDevice])
def devices() -> list[JudgeDevice]:
    now = datetime.now(UTC)
    return [
        JudgeDevice(
            device_id="d_human",
            label="Ana's phone (7 days of history)",
            trust=86,
            decision="allow",
            parts={
                "games": TrustPart(value=0.9, reason="12 games, natural tremor and reaction times"),
                "routine": TrustPart(value=0.8, reason="regular home/work pattern for 7 days"),
                "people": TrustPart(value=0.85, reason="met 5 distinct devices nearby"),
            },
            sessions=[
                JudgeSession(
                    session_id="s_h1",
                    site="lumen-bank",
                    action="transfer",
                    status="allowed",
                    shown_as="success",
                    created_at=now - timedelta(minutes=5),
                ),
            ],
        ),
        JudgeDevice(
            device_id="d_bot",
            label="Emulator bot",
            trust=8,
            decision="tarpit",
            parts={
                "games": TrustPart(value=0.05, reason="last verdict: bot (perfectly smooth input)"),
                "routine": TrustPart(value=0.0, reason="no location history, mocked GPS samples"),
                "people": TrustPart(value=0.0, reason="never seen another device"),
            },
            sessions=[
                JudgeSession(
                    session_id="s_b1",
                    site="lumen-bank",
                    action="transfer",
                    status="tarpit",
                    shown_as="success",
                    created_at=now - timedelta(minutes=1),
                ),
            ],
        ),
    ]
