"""Decision at claim time. Step 2: deliberately simple; the trust engine replaces it (step 3).

Keep the signature: (db, device) -> (decision, challenge_kind).
"""

from sqlmodel import Session, col, select

from ..db import Device, GameResult


def decide(db: Session, device: Device) -> tuple[str, str | None]:
    last = db.exec(
        select(GameResult.verdict)
        .where(GameResult.device_id == device.id)
        .order_by(col(GameResult.created_at).desc(), col(GameResult.id).desc())
    ).first()
    if last is None:
        return "challenge", "tilt-ball"  # new device: prove yourself with a game
    if last == "bot":
        return "tarpit", None  # caught once → fake success from now on (API.md bands)
    if last == "unsure":
        return "challenge", "tilt-ball"  # not convinced yet: play again
    return "allow", None
