from datetime import UTC, datetime

import numpy as np

from app.models import Challenge, TelemetryEvent
from app.scoring import score
from app.scoring.light import DUR, _color_at, commands, schedule


def challenge(seed: int) -> Challenge:
    return Challenge(id=f"c{seed}", kind="light", seed=seed, expires_at=datetime.now(UTC))


def test_schedule_and_commands_match_js():
    # values produced by schedule(seed) / commands(seed) in frontend/src/games/light/world.ts
    ts, cs = schedule(0)
    assert len(ts) == 19
    assert list(ts[:4]) == [0, 500, 1186, 1932]
    assert [tuple(c) for c in cs[:2]] == [(40, 255, 40), (255, 40, 40)]
    assert len(schedule(42)[0]) == 20 and list(schedule(42)[0][:2]) == [0, 679]
    assert [c["name"] for c in commands(0)] == ["Closed_Fist", "Victory", "Pointing_Up"]
    assert [c["name"] for c in commands(42)] == ["ILoveYou", "Thumb_Up", "Closed_Fist"]
    assert [c["name"] for c in commands(123456)] == ["Open_Palm", "ILoveYou", "Pointing_Up"]


def simulate(seed: int, kind: str, fps: float = 15, rng_seed: int = 0) -> list[TelemetryEvent]:
    """face = reflects the screen (120 ms lag) + makes each sign ~0.8-1.4 s after its command ·
    photo = drift + noise, no signs · replay = a real recording from ANOTHER session (its colours,
    its signs) · signbot = makes the right signs (reads the screen) but its face doesn't reflect."""
    rng = np.random.default_rng(rng_seed)
    other = seed + 999_983
    shown = schedule(seed if kind == "face" else other)
    cmds = commands(other if kind == "replay" else seed)
    delays = rng.uniform(800, 1400, 3)
    out, drift = [], np.zeros(3)
    for t in np.arange(0, DUR, 1000 / fps):
        drift = drift + rng.normal(0, 0.6, 3)
        skin = np.array([150, 112, 95]) + drift + rng.normal(0, 1.5, 3)
        if kind in ("face", "replay"):
            skin = skin + 0.05 * (_color_at(shown, np.array([t - 120]))[0] - 150)
        r, g, b = (float(v) for v in skin)
        out.append(TelemetryEvent(t=int(t), type="skin", data={"r": r, "g": g, "b": b}))
        sign = "None"
        if kind != "photo":
            for c, d in zip(cmds, delays, strict=True):
                if c["start"] + d <= t < c["end"]:
                    sign = c["name"]
        out.append(TelemetryEvent(t=int(t), type="gesture", data={"g": sign, "s": 0.8}))
    return out


def verdicts(kind, fps=15, n=10):
    return [score(challenge(s), simulate(s, kind, fps, rng_seed=s)).verdict for s in range(n)]


def test_real_face_with_signs_passes():
    for fps in (15, 30):
        assert verdicts("face", fps).count("human") >= 9


def test_photo_replay_and_sign_bot_never_pass():
    for kind in ("photo", "replay", "signbot"):
        v = verdicts(kind)
        assert "human" not in v and v.count("bot") >= 7, (kind, v)


def test_sign_already_up_or_instant_does_not_count():
    seed = 3
    c0 = commands(seed)[0]
    base = [e for e in simulate(seed, "face", 15, 1) if e.type == "skin"]
    held = [  # the first sign is shown from the start (before its command), then nothing
        TelemetryEvent(t=e.t, type="gesture", data={"g": c0["name"], "s": 0.9}) for e in base
    ]
    assert score(challenge(seed), base + held).signals["signs_done"] == 0


def test_no_face_is_not_judged():
    assert score(challenge(1), []).verdict == "unsure"
