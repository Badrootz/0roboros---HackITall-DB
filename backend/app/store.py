"""Challenge storage. In-memory (they live 2 minutes); results go to SQLite via /api/verify."""

import secrets
from datetime import UTC, datetime, timedelta

from .models import Challenge

TTL = timedelta(minutes=2)
_challenges: dict[str, Challenge] = {}
_session_of: dict[str, str] = {}  # challenge id → verification session it was issued for


def create(kind: str, session_id: str | None = None) -> Challenge:
    c = Challenge(
        id=secrets.token_urlsafe(12),
        kind=kind,
        seed=secrets.randbits(32),
        expires_at=datetime.now(UTC) + TTL,
    )
    _challenges[c.id] = c
    if session_id:
        _session_of[c.id] = session_id
    return c


def session_of(challenge_id: str) -> str | None:
    return _session_of.get(challenge_id)


def consume(challenge_id: str) -> Challenge | None:
    """One-shot: a challenge can be verified once (blocks replaying the same answer)."""
    _session_of.pop(challenge_id, None)
    c = _challenges.pop(challenge_id, None)
    if c is None or c.expires_at < datetime.now(UTC):
        return None
    return c
