"""STUB: fixed responses for the QR verification flow (docs/API.md)."""

from datetime import UTC, datetime, timedelta

from fastapi import APIRouter

from ..models import ClaimResult, SessionCreate, SessionCreated, SessionStatus

router = APIRouter(prefix="/api", tags=["sessions"])


@router.post("/sessions", response_model=SessionCreated)
def create_session(req: SessionCreate) -> SessionCreated:
    return SessionCreated(
        session_id="s_demo",
        qr_url="oroboros://verify/s_demo",
        expires_at=datetime.now(UTC) + timedelta(minutes=2),
    )


@router.get("/sessions/{session_id}", response_model=SessionStatus)
def get_session(session_id: str) -> SessionStatus:
    # Stub: always final so the bank page can finish its polling loop.
    return SessionStatus(status="allowed", shown_as="success")


@router.post("/sessions/{session_id}/claim", response_model=ClaimResult)
def claim_session(session_id: str) -> ClaimResult:
    # Stub: always ask for a game so the WebView path can be built and tested.
    return ClaimResult(decision="challenge", challenge_kind="tilt-ball")
