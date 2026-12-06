"""Decision at claim time, from the trust engine.

Bands (docs/API.md): ≥75 allow · 40–75 challenge · 20–40 step_up · <20 step_up.
Tarpit only for a *sure* bot (engine.sure_bot): a low score alone is not proof — new and clumsy
humans just play again. A device still in the 3-game tutorial gets a challenge.

Risk on top (needs the session): amount ≥ 1000 → at least a challenge; and 20% of "allow"s are
spot-checked with a game (deterministic per session, so tests and the server agree).
"""

import hashlib
import os

from sqlmodel import Session

from ..db import Device, VerifySession
from ..scoring import SCORERS
from .engine import ONBOARDING_GAMES, games_played, last_game, recent_sure_bot, trust_for


def band(score: int) -> str:
    if score >= 75:
        return "allow"
    if score >= 40:
        return "challenge"
    if score >= 20:
        return "step_up"
    return "tarpit"


TUTORIAL_KINDS = ("tilt-ball", "sword", "rune")
DEFAULT_KINDS = "tilt-ball,sword,rune,light,zone"
SAFE_KINDS = ["tilt-ball", "sword"]


def rotation() -> list[str]:
    """Games handed out after the tutorial, from env OROBOROS_KINDS (comma list, read on every
    call). Only kinds with a scorer; unknown names ignored; nothing left → the two safe games.
    Demo safety: OROBOROS_KINDS=tilt-ball,sword make share."""
    names = os.environ.get("OROBOROS_KINDS", DEFAULT_KINDS).split(",")
    kinds = list(dict.fromkeys(k.strip() for k in names if k.strip() in SCORERS))
    return kinds or SAFE_KINDS


def next_kind(db: Session, device: Device) -> str:
    """Rotate games so one script does not fit all. The 3-game tutorial is always tilt-ball →
    sword → rune (the app has intro texts for those); after it, the OROBOROS_KINDS rotation."""
    played = games_played(db, device)
    if played < ONBOARDING_GAMES:
        return TUTORIAL_KINDS[played % len(TUTORIAL_KINDS)]
    kinds = rotation()
    return kinds[played % len(kinds)]


BIG_AMOUNT = 1000
SPOT_CHECK_PERCENT = 20


def spot_check(session_id: str) -> bool:
    """True for ~20% of sessions. Keyed by a server secret so a bot can't pick lucky session ids."""
    secret = os.environ.get("OROBOROS_SPOT_SECRET", "dev-only-spot-secret")
    h = hashlib.sha256(f"{secret}:{session_id}".encode()).digest()
    return int.from_bytes(h[:4], "big") % 100 < SPOT_CHECK_PERCENT


def decide(
    db: Session, device: Device, session: VerifySession | None = None
) -> tuple[str, str | None]:
    """(decision, challenge_kind). Internal: may return "tarpit" — claim turns it into a decoy."""
    decision, kind = _decide_trust(db, device)
    if decision == "allow" and session is not None:
        if (session.amount or 0) >= BIG_AMOUNT or spot_check(session.id):
            return "challenge", next_kind(db, device)
    return decision, kind


def _decide_trust(db: Session, device: Device) -> tuple[str, str | None]:
    if recent_sure_bot(db, device):
        return "tarpit", None  # sticky for 7 days, even if the decoy game went well
    last = last_game(db, device)
    if last is not None and last.verdict == "bot":
        return "step_up", next_kind(db, device)  # one shaky game: play again + biometric
    if last is None or games_played(db, device) < ONBOARDING_GAMES:
        return "challenge", next_kind(db, device)  # tutorial
    decision = band(trust_for(db, device)[0])
    if decision == "tarpit":
        decision = "step_up"  # low trust without bot evidence: make them work, don't fake success
    if decision in ("challenge", "step_up"):
        return decision, next_kind(db, device)
    return decision, None
