from app.scoring import score
from app.scoring.tilt_ball import (
    GUST_ACCEL,
    JUMP_WIND,
    gust_schedule,
    is_jump,
    target_spots,
    wind_dirs,
)
from tests.sim_tilt_ball import challenge, simulate


def test_schedule_matches_js():
    # values produced by gustSchedule(0) in frontend/src/games/tilt-ball/world.ts
    gusts, duration = gust_schedule(0)
    assert [g["t"] for g in gusts] == [4119, 6094, 8632, 11129, 14013, 16604, 19087]
    assert abs(gusts[1]["angle"] - 2.936307310676979) < 1e-12
    assert duration == 21059
    # the old 5-gust game (recordings before 2026-12-06) is the same schedule, cut after gust 5
    old, old_duration = gust_schedule(0, 5)
    assert old == gusts[:5] and old_duration == 16129


def test_target_and_wind_match_js():
    # targetSpots / windAt (gustSchedule(12345)) in world.ts: the ring jumps on events 1, 3, 5,
    # every event blows (plain gusts along their angle, jumps from the new spot toward the old)
    js_spots = [[0, 0], [-0.4492, -0.0266], [-0.4492, -0.0266], [0.4358, -0.1121],
                [0.4358, -0.1121], [-0.4437, 0.075], [-0.4437, 0.075]]
    js_wind = [[-0.6982, 1.8742], [1.9965, 0.1184], [0.2057, -1.9894], [-1.9907, 0.1922],
               [1.963, -0.3829], [1.9562, -0.4162], [1.3243, -1.4988]]
    gusts = gust_schedule(12345)[0]
    wind = [[v * (JUMP_WIND if is_jump(i) else GUST_ACCEL) for v in d]
            for i, d in enumerate(wind_dirs(gusts))]
    for ours, js in ((target_spots(gusts), js_spots), (wind, js_wind)):
        assert all(abs(a - b) < 1e-4 for p, q in zip(ours, js, strict=True) for a, b in zip(p, q))


def verdicts(player):
    return [score(challenge(s), simulate(s, player, rng_seed=s)).verdict for s in range(10)]


def test_perfect_bot_is_caught():
    assert all(v == "bot" for v in verdicts("bot"))


def test_simulated_human_mostly_passes():
    assert verdicts("human").count("human") >= 7


def test_sneaky_bot_is_caught():
    # wind + jumping ring (2026-12-06): caught mainly by its jittery (white-noise) movement
    v = verdicts("sneaky")
    assert "human" not in v and v.count("bot") >= 8


def test_human_who_does_not_explore_is_not_called_a_bot():
    assert "bot" not in verdicts("calm_human")
