"""Real games recorded with "Save recording" on the demo page — a guard for threshold tuning.

tests/real_games/: jury1..4 = hackathon jury members playing for the first time (anonymous, only
hand points, no video), p01 = a reacting-but-gentle player that the old 0.15 threshold missed,
bot-sneaky = our sneaky bot. Tilt-ball recordings before 2026-12-06 have 5 gusts (now 7). If a scorer change makes a real person lose
`human` or lets the bot through, this fails. Add more real people here as `<tag>-<kind>.json`.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from app.models import Challenge, TelemetryEvent
from app.scoring import score
from app.scoring.tilt_ball import gust_count_for_recording

FILES = sorted((Path(__file__).parent / "real_games").glob("*.json"))


def rescore(path: Path):
    rec = json.loads(path.read_text(encoding="utf-8"))
    ch = Challenge(id="real", kind=rec["kind"], seed=rec["seed"], expires_at=datetime.now(UTC))
    events = [TelemetryEvent(**e) for e in rec["events"]]
    opts = {"gust_count": gust_count_for_recording(rec["seed"], events)} if rec["kind"] == "tilt-ball" else {}
    return rec, score(ch, events, **opts)


@pytest.mark.parametrize("path", FILES, ids=[f.stem for f in FILES])
def test_real_game(path: Path):
    rec, v = rescore(path)
    if rec["player"] == "hand":
        assert v.verdict == "human", (path.name, v.human_score, v.signals)
    else:
        assert v.verdict != "human", (path.name, v.human_score, v.signals)
