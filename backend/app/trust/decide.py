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


TUTORIAL_KINDS = ("rune", "zone", "light")  # game 1, 2, 3 of the onboarding tutorial
DEFAULT_KINDS = "tilt-ball,sword"  # bank sessions (challenge, step_up, the tarpit decoy)
SAFE_KINDS = ["tilt-ball", "sword"]


def rotation() -> list[str]:
    """Games handed out in sessions, from env OROBOROS_KINDS (comma list, read on every call).
    Only kinds with a scorer; unknown names ignored; nothing left → the two safe games."""
    names = os.environ.get("OROBOROS_KINDS", DEFAULT_KINDS).split(",")
    kinds = list(dict.fromkeys(k.strip() for k in names if k.strip() in SCORERS))
    return kinds or SAFE_KINDS


def tutorial_kind(db: Session, device: Device) -> str | None:
    """The tutorial's next game (GET /api/devices/me/onboarding): fixed order rune → zone → light;
    None once 3 games are played (any kind, any verdict)."""
    played = games_played(db, device)
    return TUTORIAL_KINDS[played] if played < ONBOARDING_GAMES else None


def session_kind(db: Session, device: Device) -> str:
    """The game a session asks for: alternates through rotation() (default tilt-ball, sword) by
    games played, so one script does not fit all."""
    kinds = rotation()
    return kinds[games_played(db, device) % len(kinds)]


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
            return "challenge", session_kind(db, device)
    return decision, kind


def _decide_trust(db: Session, device: Device) -> tuple[str, str | None]:
    if recent_sure_bot(db, device):
        return "tarpit", None  # sticky for 7 days, even if the decoy game went well
    last = last_game(db, device)
    if last is not None and last.verdict == "bot":
        return "step_up", session_kind(db, device)  # one shaky game: play again + biometric
    if last is None or games_played(db, device) < ONBOARDING_GAMES:
        return "challenge", session_kind(db, device)  # tutorial
    decision = band(trust_for(db, device)[0])
    if decision == "tarpit":
        decision = "step_up"  # low trust without bot evidence: make them work, don't fake success
    if decision in ("challenge", "step_up"):
        return decision, session_kind(db, device)
    return decision, None
