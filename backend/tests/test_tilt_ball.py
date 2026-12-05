from app.scoring import score
from app.scoring.tilt_ball import gust_schedule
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


def verdicts(player):
    return [score(challenge(s), simulate(s, player, rng_seed=s)).verdict for s in range(10)]


def test_perfect_bot_is_caught():
    assert all(v == "bot" for v in verdicts("bot"))


def test_simulated_human_mostly_passes():
    assert verdicts("human").count("human") >= 7


def test_sneaky_bot_is_caught():
    assert verdicts("sneaky").count("bot") >= 8


def test_human_who_does_not_explore_is_not_called_a_bot():
    assert "bot" not in verdicts("calm_human")
