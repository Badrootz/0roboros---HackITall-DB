"""Turns raw telemetry into a human score.

Each challenge kind can register its own scorer. `baseline` is the fallback and uses
generic signals that work for any pointer/sensor stream.
"""

from collections.abc import Callable

from ..models import Challenge, TelemetryEvent, Verdict
from .baseline import baseline
from .light import score_light
from .rune import score_rune
from .sword import score_sword
from .tilt_ball import score_tilt_ball
from .zone import score_zone

Scorer = Callable[[Challenge, list[TelemetryEvent]], dict[str, float]]

SCORERS: dict[str, Scorer] = {
    "tilt-ball": score_tilt_ball,
    "sword": score_sword,
    "rune": score_rune,
    "light": score_light,
    "zone": score_zone,
}


def score(challenge: Challenge, telemetry: list[TelemetryEvent], **opts) -> Verdict:
    """`opts` go to the scorer (offline tools only, e.g. gust_count for old tilt-ball recordings)."""
    signals = SCORERS.get(challenge.kind, baseline)(challenge, telemetry, **opts)
    s = max(0.0, min(1.0, signals.pop("human_score", 0.5)))
    verdict = "human" if s >= 0.7 else "bot" if s <= 0.3 else "unsure"
    return Verdict(challenge_id=challenge.id, human_score=s, verdict=verdict, signals=signals)
