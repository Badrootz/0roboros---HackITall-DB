from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import Session

from .. import store
from ..auth import optional_device
from ..db import Device, GameResult, VerifySession, get_db
from ..models import Ack, Challenge, Verdict, VerifyRequest
from ..scoring import SCORERS, score
from ..timing import even_timing
from ..trust.engine import sure_bot
from .sessions import finish, load_session

router = APIRouter(prefix="/api", tags=["challenges"])

# game verdict → final session status. A bot verdict becomes a tarpit only when we're sure
# (engine.sure_bot); otherwise it's a plain "denied" and the next claim asks for another game.
STATUS_FOR = {"human": "allowed", "unsure": "denied", "bot": "denied"}


def require_claimer(device: Device | None, sess: VerifySession) -> Device:
    """A game for a session counts only from the device that claimed it."""
    if device is None:
        raise HTTPException(401, "session games need Authorization: Bearer <device_token>")
    if device.id != sess.device_id:
        raise HTTPException(403, "session was claimed by another device")
    return device


@router.get("/challenge", response_model=Challenge)
def new_challenge(
    kind: str | None = None,
    session: str | None = None,
    device: Device | None = Depends(optional_device),
    db: Session = Depends(get_db),
) -> Challenge:
    if session is None:
        # only real games: a placeholder scorer (baseline) or an unknown kind was a free "human"
        # (docs/RED-TEAM.md, attack 1)
        if kind is not None and kind not in SCORERS:
            raise HTTPException(400, f"unknown game kind; one of {sorted(SCORERS)}")
        return store.create(kind or "tilt-ball")
    s = load_session(db, session)
    require_claimer(device, s)
    if s.status != "claimed":
        raise HTTPException(409, f"session is {s.status}, not waiting for a game")
    # the SERVER picked this session's game at claim; the client can't swap it for an easier one
    game = s.challenge_kind or "tilt-ball"
    if kind is not None and kind != game:
        raise HTTPException(400, f"this session's game is {game}")
    return store.create(game, session_id=s.id)


@router.post("/verify", response_model=Verdict | Ack)
def verify(
    req: VerifyRequest,
    device: Device | None = Depends(optional_device),
    db: Session = Depends(get_db),
) -> Verdict | Ack:
    """No session (web demo): the full verdict. With a session (what the app / a bot uses): only
    {"ok": true} — no verdict, score or signals, and the same response time for every outcome."""
    if req.session_id or store.session_of(req.challenge_id):
        with even_timing():
            _check_and_score(req, device, db)
            return Ack()
    return _check_and_score(req, device, db)


def _check_and_score(req: VerifyRequest, device: Device | None, db: Session) -> Verdict:
    linked = store.session_of(req.challenge_id)
    if req.session_id and req.session_id != linked:
        # a session only counts a game fetched for it (GET /api/challenge?session=…)
        raise HTTPException(400, "challenge was not issued for this session")
    session_id = req.session_id or linked

    sess = None
    if session_id:
        sess = load_session(db, session_id)
        require_claimer(device, sess)
        if sess.status != "claimed":
            raise HTTPException(409, f"session is {sess.status}, not waiting for a game")

    challenge = store.consume(req.challenge_id)
    if challenge is None:
        raise HTTPException(410, "challenge unknown, expired or already used")
    verdict = score(challenge, req.telemetry)

    result = GameResult(
        device_id=device.id if device else None,
        session_id=sess.id if sess else None,
        kind=challenge.kind,
        human_score=verdict.human_score,
        verdict=verdict.verdict,
        signals=verdict.signals,
    )
    db.add(result)
    db.flush()  # so sure_bot sees this game next to the earlier ones
    if sess is not None:
        decoy = sess.decision == "tarpit"  # a sure bot at claim: the game was a decoy
        sure = decoy or (device is not None and sure_bot(db, device, result) is not None)
        finish(sess, "tarpit" if sure else STATUS_FOR[verdict.verdict])
        db.add(sess)
    db.commit()
    return verdict
