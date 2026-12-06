"""Real phone rounds (data/recordings/p3-phone, the demo phone in the app WebView) — the guard for
scorer thresholds tuned on real people (data/splits.json). Laptop rounds (data/recordings/p1) are
kept for reference only: the app is the target platform.

- every phone round of a tuned game must score `human`
- the same rounds replayed on other seeds (what an attacker with one recording does) never `human`
The simulated bots stay `bot` in tests/test_<game>.py.
"""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from app.models import Challenge, TelemetryEvent
from app.scoring import score

PHONE = Path(__file__).resolve().parents[2] / "data" / "recordings" / "p3-phone"
TUNED = ("tilt-ball", "sword", "light", "zone", "rune")
REPLAY_KINDS = ("zone",)  # tilt-ball / sword replays are blocked by the seed check (test_replay.py)


def rounds(kinds):
    out = []
    for f in sorted(PHONE.glob("*.json")):
        rec = json.loads(f.read_text(encoding="utf-8"))
        if rec["kind"] in kinds:
            out.append(pytest.param(rec, id=f.stem.replace("oroboros-", "")))
    return out


def rescore(rec, seed=None):
    ch = Challenge(
        id="real",
        kind=rec["kind"],
        seed=rec["seed"] if seed is None else seed,
        expires_at=datetime.now(UTC),
    )
    return score(ch, [TelemetryEvent(**e) for e in rec["events"]])


@pytest.mark.parametrize("rec", rounds(TUNED))
def test_real_phone_round_is_human(rec):
    v = rescore(rec)
    assert v.verdict == "human", (v.human_score, v.signals)


@pytest.mark.parametrize("rec", rounds(REPLAY_KINDS))
def test_real_round_replayed_on_another_seed_is_not_human(rec):
    for k in range(1, 4):
        v = rescore(rec, (rec["seed"] + k * 7919) % 2**32)
        assert v.verdict != "human", (k, v.human_score, v.signals)
