"""Replay guard (red team fix 5): a game recorded for one seed can't be scored on another.
Every frame carries what the player saw (tilt-ball: the ring tx/ty, sword: the sword sx); the
server recomputes it from *this* challenge's seed. Tilt-ball's ball is re-simulated server-side."""

import json
from pathlib import Path

import pytest

from app.models import TelemetryEvent
from app.scoring import score
from tests import sim_sword, sim_tilt_ball

SIMS = {"tilt-ball": sim_tilt_ball, "sword": sim_sword}


@pytest.mark.parametrize("kind", SIMS)
@pytest.mark.parametrize("seed", [3, 11, 42])
def test_own_seed_passes_another_seed_is_a_bot(kind, seed):
    sim = SIMS[kind]
    played = sim.simulate(seed, "human", rng_seed=seed)
    own = score(sim.challenge(seed), played)
    assert "seed_mismatch" not in own.signals
    other = score(sim.challenge(seed + 1000), played)
    assert other.verdict == "bot" and other.signals["seed_mismatch"] == 1


@pytest.mark.parametrize("kind,field", [("tilt-ball", "tx"), ("sword", "sx")])
def test_stripping_the_seed_fields_is_a_bot(kind, field):
    sim = SIMS[kind]
    played = [
        TelemetryEvent(t=e.t, type=e.type, data={k: v for k, v in e.data.items() if k != field})
        for e in sim.simulate(5, "human", rng_seed=5)
    ]
    assert score(sim.challenge(5), played).signals["seed_mismatch"] == 1


@pytest.mark.parametrize("path", sorted((Path(__file__).parent / "real_games").glob("*-sword.json")))
def test_real_sword_recording_only_counts_on_its_own_seed(path):
    rec = json.loads(path.read_text())
    events = [TelemetryEvent(**e) for e in rec["events"]]
    assert "seed_mismatch" not in score(sim_sword.challenge(rec["seed"]), events).signals
    assert score(sim_sword.challenge(rec["seed"] + 1), events).verdict == "bot"


def test_a_faked_ball_is_ignored():
    """The client claims the ball sat on the ring all game: the server's own ball decides."""
    played = sim_tilt_ball.simulate(7, "human", rng_seed=7)
    honest = score(sim_tilt_ball.challenge(7), played)
    faked = [
        TelemetryEvent(t=e.t, type=e.type, data={**e.data, "bx": e.data["tx"], "by": e.data["ty"]})
        if e.type == "frame" else e
        for e in played
    ]
    lied = score(sim_tilt_ball.challenge(7), faked)
    assert lied.signals["on_target"] == pytest.approx(honest.signals["on_target"])
    assert lied.signals["ball_drift"] > 0.05
