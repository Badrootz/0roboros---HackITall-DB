from app.scoring import score
from app.scoring.sword import drop_schedule
from tests.sim_sword import challenge, simulate


def test_schedule_matches_js():
    # values produced by dropSchedule(0) in frontend/src/games/sword/world.ts
    drops, duration = drop_schedule(0)
    assert [d["t"] for d in drops] == [1500, 3820, 6304, 8425, 10692, 13317]
    assert [d["switch_at"] for d in drops] == [None, 423, 416, None, None, None]
    assert abs(drops[1]["x"] - 0.5225245413603261) < 1e-12
    assert abs(drops[1]["x2"] - -0.5961005537770688) < 1e-12
    assert duration == 15217


def verdicts(player):
    return [score(challenge(s), simulate(s, player, rng_seed=s)).verdict for s in range(10)]


def test_perfect_bot_is_caught():
    assert verdicts("bot").count("bot") >= 9


def test_sneaky_bot_is_caught():
    assert verdicts("sneaky").count("bot") >= 9


def test_simulated_human_mostly_passes():
    v = verdicts("human")
    assert v.count("human") >= 8 and "bot" not in v


def test_idle_player_is_not_judged():
    assert set(verdicts("idle")) == {"unsure"}
