"""Motion sensors (app/scoring/env.py): an emulator's frozen accelerometer is a red flag in every game;
a real phone's noisy one, or no motion at all (desktop web), never changes the score."""

import math
import random

import pytest

from app.models import TelemetryEvent
from app.scoring import score
from app.scoring.env import env_check
from tests import sim_sword, sim_tilt_ball, test_rune

G = 9.80665
GAMES = {  # kind -> (challenge, human telemetry) for one seed
    "tilt-ball": lambda s: (
        sim_tilt_ball.challenge(s),
        sim_tilt_ball.simulate(s, "human", rng_seed=s),
    ),
    "sword": lambda s: (sim_sword.challenge(s), sim_sword.simulate(s, "human", rng_seed=s)),
    "rune": lambda s: (test_rune.challenge(s), test_rune.simulate(s, "human", rng_seed=s)),
}


def motion(vectors) -> list[TelemetryEvent]:
    """~30 Hz motion events, rounded to 3 decimals like frontend/src/lib/telemetry.ts."""
    return [
        TelemetryEvent(
            t=33 * i, type="motion", data={k: round(v, 3) for k, v in zip(("ax", "ay", "az"), a)}
        )
        for i, a in enumerate(vectors)
    ]


def emulator_constant(n=300):
    return motion([(0.0, G, 0.0)] * n)  # Android emulator: frozen gravity


def emulator_rotating(n=300):
    # "rotates" the phone but |a| stays exactly standard gravity
    return motion([(G * math.cos(i / 50), G * math.sin(i / 50), 0.0) for i in range(n)])


def real_phone(n=300, noise=0.03, seed=1):
    # held in a hand / leaning on something: gravity + sensor noise + a little tremor
    rng = random.Random(seed)
    return motion(
        [
            (
                0.3 + rng.gauss(0, noise),
                9.6 + 0.05 * math.sin(i / 7) + rng.gauss(0, noise),
                1.8 + rng.gauss(0, noise),
            )
            for i in range(n)
        ]
    )


@pytest.mark.parametrize("make", [emulator_constant, emulator_rotating])
def test_emulator_motion_is_a_flag(make):
    flags, signals = env_check(make())
    assert flags == 1 and signals == {"motion_static": 1.0, "env_flags": 1.0}


def test_real_phone_motion_is_only_a_signal():
    flags, signals = env_check(real_phone())
    assert flags == 0 and "motion_static" not in signals and "env_flags" not in signals
    assert 0.01 < signals["motion_noise"] < 0.2


def test_a_phone_lying_still_is_not_an_emulator():
    # flat on a table: only sensor noise (~0.01 m/s²), still above the 0.005 cut
    assert env_check(real_phone(noise=0.012))[0] == 0


def test_no_or_too_little_motion_is_neutral():
    assert env_check([]) == (0, {})
    assert env_check(emulator_constant(n=59)) == (0, {})  # < 60 events: can't tell


@pytest.mark.parametrize("kind", GAMES)
def test_every_game_flags_an_emulator_and_ignores_a_real_phone(kind):
    challenge, played = GAMES[kind](3)
    plain = score(challenge, played)
    assert "motion_noise" not in plain.signals and "motion_static" not in plain.signals

    phone = score(challenge, played + real_phone())
    assert phone.human_score == plain.human_score and phone.verdict == plain.verdict
    assert phone.signals["motion_noise"] > 0

    emu = score(challenge, played + emulator_constant())
    assert emu.signals["motion_static"] == 1 and emu.signals["env_flags"] == 1
    assert emu.human_score == pytest.approx(plain.human_score * 0.3)
