import math
from datetime import UTC, datetime

import numpy as np

from app.models import Challenge, TelemetryEvent
from app.scoring import score
from app.scoring.rune import make_rune

T = 3600


def challenge(seed: int) -> Challenge:
    return Challenge(id=f"c{seed}", kind="rune", seed=seed, expires_at=datetime.now(UTC))


def test_rune_matches_js():
    # values produced by makeRune(seed) in frontend/src/games/rune/world.ts
    for seed, name, p0, p200 in [
        (
            0,
            "trefoil",
            (-0.8439511321182377, 0.48336158700403675),
            (0.07235744471866327, 0.14040202157680626),
        ),
        (
            7,
            "loops",
            (-0.8485519594162794, 0.08752650411698101),
            (-0.04360705473578, 0.13231601694198702),
        ),
        (
            12345,
            "heart",
            (-0.007241542338794139, -0.3686217991468666),
            (0.1508572164979817, 0.7882448234308905),
        ),
    ]:
        got_name, P = make_rune(seed)
        assert got_name == name
        assert np.allclose(P[0], p0, atol=1e-6) and np.allclose(P[200], p200, atol=2e-3)


def _curvature(P):
    k = np.zeros(len(P))
    for i in range(len(P)):
        a, b, c = P[max(0, i - 2)], P[i], P[min(len(P) - 1, i + 2)]
        area2 = abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]))
        den = np.linalg.norm(a - b) * np.linalg.norm(b - c) * np.linalg.norm(a - c)
        k[i] = 2 * area2 / den if den > 1e-12 else 0
    return k


def simulate(seed: int, player: str, fps: float = 30, rng_seed: int = 0) -> list[TelemetryEvent]:
    """linear = constant speed + shake · law = slows in curves (knows the law) + shake ·
    human = slows in curves + drifts off the line smoothly and comes back."""
    rng = np.random.default_rng(rng_seed)
    _, P = make_rune(seed)
    seg = np.r_[0, np.linalg.norm(np.diff(P, axis=0), axis=1)]
    if player == "linear":
        at = np.cumsum(seg)
    else:
        at = np.cumsum(seg * np.clip(_curvature(P), 0.1, 200) ** (1 / 3))
    at = at / at[-1] * T
    out, drift, dv = [], np.zeros(2), np.zeros(2)
    for t in np.arange(0, T, 1000 / fps):
        p = np.array([np.interp(t, at, P[:, 0]), np.interp(t, at, P[:, 1])])
        if player == "human":
            h = 1 / fps
            dv = dv * 0.9 + rng.normal(0, 0.25 * h, 2) - drift * 3 * h
            drift = drift + dv
            p = p + drift + rng.normal(0, 0.004, 2)
        else:
            p = p + rng.normal(0, 0.012, 2)
        out.append(
            TelemetryEvent(t=int(t), type="frame", data={"x": float(p[0]), "y": float(p[1])})
        )
    return out


def verdicts(player, fps=30):
    return [score(challenge(s), simulate(s, player, fps, rng_seed=s)).verdict for s in range(10)]


def test_constant_speed_bot_is_caught():
    for fps in (30, 13):
        assert verdicts("linear", fps).count("bot") >= 9


def test_bot_that_knows_the_law_is_caught_by_drift():
    for fps in (30, 13):
        assert verdicts("law", fps).count("bot") >= 9


def test_simulated_human_passes():
    for fps in (30, 13):
        v = verdicts("human", fps)
        assert v.count("human") >= 8 and "bot" not in v


def test_not_drawing_is_not_judged():
    idle = [TelemetryEvent(t=i * 33, type="frame", data={"x": 0.0, "y": 0.0}) for i in range(60)]
    assert score(challenge(1), idle).verdict == "unsure"
    assert score(challenge(1), []).verdict == "unsure"


def test_curvature_helper_sane():
    t = np.linspace(0, 2 * math.pi, 200)
    circle = np.stack([0.5 * np.cos(t), 0.5 * np.sin(t)], axis=1)
    assert abs(np.median(_curvature(circle)) - 2.0) < 0.05
