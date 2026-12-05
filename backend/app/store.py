"""Challenge storage. In-memory for now; swap for SQLite only if we need persistence."""

import secrets
from datetime import UTC, datetime, timedelta

from .models import Challenge

TTL = timedelta(minutes=2)
_challenges: dict[str, Challenge] = {}


def create(kind: str) -> Challenge:
    c = Challenge(
        id=secrets.token_urlsafe(12),
        kind=kind,
        seed=secrets.randbits(32),
        expires_at=datetime.now(UTC) + TTL,
    )
    _challenges[c.id] = c
    return c


def consume(challenge_id: str) -> Challenge | None:
    """One-shot: a challenge can be verified once (blocks replaying the same answer)."""
    c = _challenges.pop(challenge_id, None)
    if c is None or c.expires_at < datetime.now(UTC):
        return None
    return c
