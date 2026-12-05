"""Real games recorded with "Save recording" on the demo page — a guard for threshold tuning.

tests/real_games/: jury1..4 = hackathon jury members playing for the first time (anonymous, only
hand points, no video), bot-sneaky = our sneaky bot. If a scorer change makes a real person lose
`human` or lets the bot through, this fails. Add more real people here as `<tag>-<kind>.json`.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from app.models import Challenge, TelemetryEvent
from app.scoring import score

FILES = sorted((Path(__file__).parent / "real_games").glob("*.json"))


def rescore(path: Path):
    rec = json.loads(path.read_text(encoding="utf-8"))
    ch = Challenge(id="real", kind=rec["kind"], seed=rec["seed"], expires_at=datetime.now(UTC))
    return rec, score(ch, [TelemetryEvent(**e) for e in rec["events"]])


@pytest.mark.parametrize("path", FILES, ids=[f.stem for f in FILES])
def test_real_game(path: Path):
    rec, v = rescore(path)
    if rec["player"] == "hand":
        assert v.verdict == "human", (path.name, v.human_score, v.signals)
    else:
        assert v.verdict != "human", (path.name, v.human_score, v.signals)
