"""Find the zone (app/scoring/zone.py): the server rebuilds the zone from the seed and scores how the
hand trails it. Simulated players in tests/sim_zone.py."""

import pytest

from app.models import TelemetryEvent
from app.scoring import score
from app.scoring.zone import resim_ball, zone_at, zone_path
from tests.sim_zone import challenge, simulate


def test_path_and_ball_match_js():
    # zonePath(12345) / zoneAt / stepBall in frontend/src/games/noise/world.ts (node, 5 decimals)
    js = {
        "dir": [0.9919, -0.12703],
        "p": [0.53405, 1.08889, 0.84076, 1.11462, 2.18323, 0.46343, 4.81541, 6.26325],
        "pts": [
            [0.13761, 0.37682],
            [0.46883, -0.42336],
            [0.45286, 0.00243],
            [-0.16686, 0.35139],
            [-0.51846, -0.02103],
            [0.15493, -0.19712],
            [0.51348, 0.47576],
        ],
        "ball": [0.44869, -0.26921],  # 30 ticks from (0, 0) toward the cursor (0.5, -0.3)
    }
    d, p = zone_path(12345)
    assert d == pytest.approx(js["dir"], abs=1e-5) and p == pytest.approx(js["p"], abs=1e-5)
    xs, ys = zone_at(p, [-3000, 0, 1000, 2500, 5000, 7777, 12000])
    ours = [v for x, y in zip(xs, ys, strict=True) for v in (x, y)]
    assert ours == pytest.approx([v for pt in js["pts"] for v in pt], abs=1e-5)
    bx, by = resim_ball([0.5] * 30, [-0.3] * 30, 0.0, 0.0)
    assert [bx[-1], by[-1]] == pytest.approx(js["ball"], abs=1e-5)


def verdicts(player, n=20):
    return [score(challenge(s), simulate(s, player, rng_seed=s)).verdict for s in range(n)]


@pytest.mark.parametrize("player", ["human", "calm"])
def test_simulated_humans_pass(player):
    assert verdicts(player).count("human") >= 19


def test_perfect_tracking_with_zero_lag_is_a_bot():
    assert set(verdicts("bot")) == {"bot"}


@pytest.mark.parametrize("player", ["sneaky", "fixed"])
def test_delayed_bots_never_pass(player):
    # fixed delay + white-noise jitter (sneaky) or perfectly smooth (fixed): never human
    v = verdicts(player)
    assert "human" not in v and v.count("bot") >= 18, v


def test_too_few_frames_or_a_parked_cursor_is_unsure():
    assert score(challenge(1), simulate(1, "human")[:99]).verdict == "unsure"
    assert set(verdicts("idle", 10)) == {"unsure"}


def test_a_human_game_replayed_on_another_seed_does_not_pass():
    v = [score(challenge(s + 500), simulate(s, "human", rng_seed=s)).verdict for s in range(20)]
    assert "human" not in v, v


def test_a_faked_ball_is_ignored():
    played = simulate(4, "human", rng_seed=4)
    honest = score(challenge(4), played)
    lied = score(
        challenge(4),
        [TelemetryEvent(t=e.t, type=e.type, data={**e.data, "bx": 0.0, "by": 0.0}) for e in played],
    )
    assert lied.signals["in_zone"] == pytest.approx(honest.signals["in_zone"], abs=0.02)
    assert honest.signals["ball_drift"] < 0.01 < lied.signals["ball_drift"]
