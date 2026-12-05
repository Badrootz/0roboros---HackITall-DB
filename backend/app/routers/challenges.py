from fastapi import APIRouter, HTTPException

from .. import store
from ..models import Challenge, Verdict, VerifyRequest
from ..scoring import score

router = APIRouter(prefix="/api", tags=["challenges"])


@router.get("/challenge", response_model=Challenge)
def new_challenge(kind: str = "baseline") -> Challenge:
    return store.create(kind)


@router.post("/verify", response_model=Verdict)
def verify(req: VerifyRequest) -> Verdict:
    challenge = store.consume(req.challenge_id)
    if challenge is None:
        raise HTTPException(410, "challenge unknown, expired or already used")
    return score(challenge, req.telemetry)
