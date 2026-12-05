"""Decision at claim time, from the trust engine.

Bands (docs/API.md): ≥75 allow · 40–75 challenge · 20–40 step_up · <20 step_up.
Tarpit only for a *sure* bot (engine.sure_bot): a low score alone is not proof — new and clumsy
humans just play again. A device still in the 3-game tutorial gets a challenge.
"""

from sqlmodel import Session

from ..db import Device
from ..scoring import SCORERS
from .engine import ONBOARDING_GAMES, games_played, last_game, sure_bot, trust_for


def band(score: int) -> str:
    if score >= 75:
        return "allow"
    if score >= 40:
        return "challenge"
    if score >= 20:
        return "step_up"
    return "tarpit"


def next_kind(db: Session, device: Device) -> str:
    """Alternate games (tutorial: tilt-ball, sword, tilt-ball) so one script does not fit all."""
    kinds = ["tilt-ball", "sword"] if "sword" in SCORERS else ["tilt-ball"]
    return kinds[games_played(db, device) % len(kinds)]


def decide(db: Session, device: Device) -> tuple[str, str | None]:
    """(decision, challenge_kind) — challenge_kind is set when a game must be played."""
    last = last_game(db, device)
    if last is not None and last.verdict == "bot":
        if sure_bot(db, device, last):
            return "tarpit", None
        return "step_up", next_kind(db, device)  # one shaky game: play again + biometric
    if last is None or games_played(db, device) < ONBOARDING_GAMES:
        return "challenge", next_kind(db, device)  # tutorial
    decision = band(trust_for(db, device)[0])
    if decision == "tarpit":
        decision = "step_up"  # low trust without bot evidence: make them work, don't fake success
    if decision in ("challenge", "step_up"):
        return decision, next_kind(db, device)
    return decision, None
