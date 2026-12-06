"""Scorer for the tilt-ball challenge.

The server knows when each gust hit (same seed → same schedule as the browser) and measures how
the player *responded*:
- reaction delay & variability: humans react ~150-500 ms late and unevenly; bots instantly or
  with a suspiciously constant delay
- smoothness: human movement flows frame to frame; bot jitter is white noise
- corrections: after a gust humans overshoot and correct in small steps
- exploration ("first sight"): humans poke around before the first gust to learn the controls
- environment flags (camera mode): webdriver / software GPU / virtual camera
Thresholds are first guesses — tune on real recordings.

Keep the schedule in sync with frontend/src/games/tilt-ball/world.ts.
"""

import math

import numpy as np

from .env import env_check
from ..models import Challenge, TelemetryEvent

GUST_COUNT = 7  # was 5 (recordings before 2026-12-06 have 5 — see recording_options)
TARGET_R = 0.22
REACT_THRESHOLD = 0.10  # how much "push back" against the gust counts as a reaction (was 0.15)
REACT_THRESHOLD_JUMP = 0.20  # a jump moves the ring >= 0.3, so the hand must travel ~that far;
# 0.10 here caught hand noise as "reactions" (sim: calm humans unsure 2/30 -> 0, sneaky cv 0.16 -> 0.05)
REACT_WINDOW_MS = 1200
# Live game since 2026-12-06: wind gusts + a target ring that jumps on every JUMP_EVERY-th event.
# Every event blows the ball away from the ring; the response we look for is always "against the
# wind" (= toward the ring). Keep in sync with world.ts.
JUMP_R = 0.45
JUMP_MIN = 0.3
JUMP_EVERY = 2  # events 1, 3, 5 jump; 0, 2, 4, 6 are plain gusts
GUST_ACCEL = 2.0  # plain gust (same as the old wind game)
JUMP_WIND = 2.0  # gust that comes with a jump, from the new spot back toward the old one


# Physics (= world.ts): the server re-plays the ball from the recorded cursor, so the client's ball
# position is never trusted and a game played for another seed doesn't keep THIS ball in THIS ring.
ACCEL, FRICTION, BALL_R = 2.2, 2.5, 0.06
ROPE_LEN, ROPE_K = 0.3, 3


def is_jump(i: int) -> bool:
    return i % JUMP_EVERY == JUMP_EVERY - 1

M32 = 0xFFFFFFFF


def mulberry32(seed: int):
    """Port of the JS PRNG in world.ts — must produce identical numbers."""
    a = seed & M32

    def rnd() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & M32
        t = ((a ^ (a >> 15)) * (a | 1)) & M32
        t = ((t + (((t ^ (t >> 7)) * (t | 61)) & M32)) & M32) ^ t
        return ((t ^ (t >> 14)) & M32) / 4294967296

    return rnd


def gust_schedule(seed: int, count: int = GUST_COUNT) -> tuple[list[dict], int]:
    r = mulberry32(seed)
    gusts, t = [], 2000
    for _ in range(count):
        t += 1800 + math.floor(r() * 1200)
        angle = r() * math.pi * 2
        dur = 400 + math.floor(r() * 300)
        gusts.append({"t": t, "angle": angle, "dur": dur})
    last = gusts[-1]
    return gusts, last["t"] + last["dur"] + 1500


def target_spots(gusts: list[dict]) -> list[tuple[float, float]]:
    """Target centre after each event (unchanged on plain gusts) — same as targetSpots() in world.ts."""
    spots, prev = [], (0.0, 0.0)
    for i, g in enumerate(gusts):
        if is_jump(i):
            p = (JUMP_R * math.cos(g["angle"]), JUMP_R * math.sin(g["angle"]))
            if math.hypot(p[0] - prev[0], p[1] - prev[1]) < JUMP_MIN:
                p = (-p[0], -p[1])
            prev = p
        spots.append(prev)
    return spots


def wind_dirs(gusts: list[dict], mode: str = "jump") -> list[tuple[float, float]]:
    """Unit wind direction of each event — same as windDir() in world.ts. Plain gust: its seeded
    angle; jump: from the new spot back toward the old one (blows the ball away from the ring)."""
    spots, out = target_spots(gusts), []
    for i, g in enumerate(gusts):
        if mode == "jump" and is_jump(i):
            prev = spots[i - 1] if i else (0.0, 0.0)
            dx, dy = prev[0] - spots[i][0], prev[1] - spots[i][1]
            n = math.hypot(dx, dy)
            out.append((dx / n, dy / n))
        else:
            out.append((math.cos(g["angle"]), math.sin(g["angle"])))
    return out


def target_track(t, gusts: list[dict]):
    """Target (tx, ty) for every frame time in t."""
    tx, ty = np.zeros_like(t), np.zeros_like(t)
    for g, (x, y) in zip(gusts, target_spots(gusts), strict=True):
        tx[t >= g["t"]], ty[t >= g["t"]] = x, y
    return tx, ty


SEED_MATCH_MIN = 0.9  # share of frames whose recorded target must be this seed's (sword: sx)


def wind_force(t_ms: float, gusts: list[dict], dirs: list[tuple[float, float]]) -> tuple[float, float]:
    """= windAt() in world.ts."""
    for i, (g, (dx, dy)) in enumerate(zip(gusts, dirs, strict=True)):
        if g["t"] <= t_ms < g["t"] + g["dur"]:
            k = JUMP_WIND if is_jump(i) else GUST_ACCEL
            return dx * k, dy * k
    return 0.0, 0.0


def resim_ball(t, ux, uy, gusts: list[dict], rope: bool = True):
    """The ball the server computes from the recorded cursor (= the game loop in TiltBall.tsx:
    starts centred and still; per frame dt = time since the last frame, capped at 50 ms; rope pull
    (camera / mouse) or the input as the force (phone tilt); wind from the seed; round arena)."""
    dirs = wind_dirs(gusts)
    x = y = vx = vy = 0.0
    bx, by = np.zeros(len(t)), np.zeros(len(t))
    for i in range(len(t)):
        dt = min((t[i] - t[i - 1]) / 1000, 0.05) if i else 0.0
        fx, fy = ux[i], uy[i]
        if rope:
            dx, dy = ux[i] - x, uy[i] - y
            d = math.hypot(dx, dy)
            k = ROPE_K * (d - ROPE_LEN) / d if d > ROPE_LEN else 0.0
            fx, fy = k * dx, k * dy
            m = math.hypot(fx, fy)
            if m > 1:
                fx, fy = fx / m, fy / m
        gx, gy = wind_force(t[i], gusts, dirs)
        vx += (fx * ACCEL + gx - FRICTION * vx) * dt
        vy += (fy * ACCEL + gy - FRICTION * vy) * dt
        x += vx * dt
        y += vy * dt
        r, mx = math.hypot(x, y), 1 - BALL_R
        if r > mx:
            nx, ny = x / r, y / r
            x, y = nx * mx, ny * mx
            vn = vx * nx + vy * ny
            if vn > 0:
                vx, vy = vx - 1.4 * vn * nx, vy - 1.4 * vn * ny
        bx[i], by[i] = x, y
    return bx, by


def recording_options(seed: int, telemetry: list[TelemetryEvent]) -> dict:
    """Offline tools only (tests, rescore): how an old recording was played. Recordings before
    2026-12-06 had wind gusts (no tx/ty in frames), the first ones only 5. The live server always
    scores the current game (jumping target, GUST_COUNT jumps)."""
    frames = [e for e in telemetry if e.type == "frame"]
    if frames and "tx" in frames[0].data:
        return {"gust_count": GUST_COUNT, "mode": "jump"}
    last = max((e.t for e in frames), default=0)
    count = min((5, GUST_COUNT), key=lambda n: abs(gust_schedule(seed, n)[1] - last))
    return {"gust_count": count, "mode": "wind"}


def ramp(x: float, lo: float, hi: float) -> float:
    """0 below lo, 1 above hi, linear in between."""
    return float(np.clip((x - lo) / (hi - lo), 0, 1))


def reaction_times(t, ux, uy, gusts, mode: str = "jump") -> list[float]:
    """Delay between each scheduled event and the start of the player's response: the cursor
    starts moving against the wind (on a jump that is toward the new ring)."""
    out = []
    for i, (g, (dx, dy)) in enumerate(zip(gusts, wind_dirs(gusts, mode), strict=True)):
        push_back = -(ux * dx + uy * dy)  # > 0 = the response we expect (against the wind)
        smooth = np.convolve(push_back, np.ones(3) / 3, mode="same")
        before = (t >= g["t"] - 250) & (t < g["t"])
        if before.sum() < 3:
            continue
        baseline = smooth[before].mean()
        after = np.where((t >= g["t"]) & (t <= g["t"] + REACT_WINDOW_MS))[0]
        threshold = REACT_THRESHOLD_JUMP if mode == "jump" and is_jump(i) else REACT_THRESHOLD
        hits = after[smooth[after] - baseline > threshold]
        if len(hits):
            out.append(float(t[hits[0]] - g["t"]))
    return out


def smooth(x, w: int):
    return np.convolve(x, np.ones(w) / w, mode="same")


def count_reversals(x, hyst: float) -> int:
    """How many times the signal changes direction by more than `hyst` (= corrections)."""
    n, direction, ext = 0, 0, x[0]
    for v in x[1:]:
        if direction == 0:
            if abs(v - ext) > hyst:
                direction, ext = (1 if v > ext else -1), v
        elif direction == 1:
            if v > ext:
                ext = v
            elif ext - v > hyst:
                n, direction, ext = n + 1, -1, v
        else:
            if v < ext:
                ext = v
            elif v - ext > hyst:
                n, direction, ext = n + 1, 1, v
    return n


def exploration(t, ux, uy, gusts) -> float:
    """First sight: how far a player swings the controls before the first gust.
    Humans poke around to learn the game; a bot sits still or only jitters."""
    early = t < min(gusts[0]["t"] - 200, 3500)
    if early.sum() < 10:
        return 0.0
    return float(np.max(np.hypot(smooth(ux, 9), smooth(uy, 9))[early]))


def settle_corrections(t, ux, uy, gusts) -> float:
    """After a gust stops: humans overshoot and fix it in several small corrections,
    a controller glides back. Average corrections per gust (both axes)."""
    counts = []
    for g in gusts:
        end = g["t"] + g["dur"]
        win = (t >= end) & (t <= end + REACT_WINDOW_MS)
        if win.sum() < 10:
            continue
        counts.append(
            count_reversals(smooth(ux, 9)[win], 0.06) + count_reversals(smooth(uy, 9)[win], 0.06)
        )
    return float(np.mean(counts)) if counts else 0.0


def motion_smoothness(t, ux, uy) -> float | None:
    """Is the moment-to-moment movement hand-like (each step continues the last one)
    or white noise (random frame to frame, like added jitter)? Lag-1 autocorrelation of
    the velocity, on 50 ms bins so browser sample-and-hold artefacts average out."""
    bins = (t // 50).astype(int)
    acs = []
    for u in (ux, uy):
        b = np.bincount(bins, weights=u) / np.maximum(np.bincount(bins), 1)
        b = b[np.bincount(bins) > 0]
        d = np.diff(b)
        if len(d) < 20 or np.std(d) < 1e-4:
            continue
        acs.append(float(np.corrcoef(d[:-1], d[1:])[0, 1]))
    return float(np.mean(acs)) if acs else None


def score_tilt_ball(
    challenge: Challenge,
    telemetry: list[TelemetryEvent],
    gust_count: int = GUST_COUNT,
    mode: str = "jump",
) -> dict[str, float]:
    gusts, _ = gust_schedule(challenge.seed, gust_count)
    frames = [e for e in telemetry if e.type == "frame"]
    if len(frames) < 100:
        return {"human_score": 0.0, "frames": float(len(frames))}

    t = np.array([e.t for e in frames], dtype=float)
    bx, by, ux, uy = (
        np.array([float(e.data.get(k, 0)) for e in frames]) for k in ("bx", "by", "ux", "uy")
    )

    if mode == "jump":
        # replay guard: every frame carries the ring the player saw; it must be *this* seed's ring
        # (a recording from another challenge, or one with tx/ty stripped, fails here)
        tx, ty = target_track(t, gusts)
        ctx, cty = (np.array([float(e.data.get(k, np.nan)) for e in frames]) for k in ("tx", "ty"))
        match = float(np.mean((np.abs(ctx - tx) < 0.01) & (np.abs(cty - ty) < 0.01)))
        if match < SEED_MATCH_MIN:
            return {"human_score": 0.0, "seed_match": match, "seed_mismatch": 1.0}

    reactions = reaction_times(t, ux, uy, gusts, mode)
    signals: dict[str, float] = {"gusts_noticed": float(len(reactions))}
    if mode == "jump":
        # never trust the client's ball: replay it from the cursor (rope, or tilt = input as force)
        sims = [resim_ball(t, ux, uy, gusts, rope) for rope in (True, False)]
        drifts = [float(np.median(np.hypot(sx - bx, sy - by))) for sx, sy in sims]
        best = int(np.argmin(drifts))
        bx, by = sims[best]
        signals["ball_drift"] = drifts[best]  # honest clients ~0.001 (browser, 35-60 fps)
    else:  # old wind recordings (offline tools only): other physics back then, trust the file
        tx, ty = 0.0, 0.0
    on_target = float(np.mean(np.hypot(bx - tx, by - ty) < TARGET_R))
    signals["on_target"] = on_target

    if len(reactions) < 3:  # didn't really play — can't tell
        return {"human_score": 0.5, **signals}

    mean_rt = float(np.mean(reactions))
    cv = float(np.std(reactions) / mean_rt)
    explore = exploration(t, ux, uy, gusts)
    corrections = settle_corrections(t, ux, uy, gusts)
    smoothness = motion_smoothness(t, ux, uy)

    parts = {  # each 0..1, 1 = human-like
        "speed": (0.25, ramp(mean_rt, 100, 170)),  # faster than ~120 ms is not a person
        "variability": (0.25, ramp(cv, 0.10, 0.22)),  # humans are inconsistent
        # 0.25-0.55 (was 0.15-0.45): real hands 0.79-0.93, delayed-jitter bot 0.2-0.35 (sim: 55/60 bot)
        "smoothness": (0.2, 0.5 if smoothness is None else ramp(smoothness, 0.25, 0.55)),
        "imperfect": (0.1, 1.0 if on_target < 0.97 else 0.3),  # flawless play is suspicious
        # bonuses: missing them is not proof of a bot (calm humans exist), so floor at 0.5
        "corrections": (0.1, 0.5 + 0.5 * ramp(corrections, 1.0, 2.5)),
        "exploration": (0.1, 0.5 + 0.5 * ramp(explore, 0.08, 0.25)),
    }
    average = sum(w * v for w, v in parts.values())
    # Hard evidence vetoes: inhuman speed or white-noise jitter drags the score down no matter
    # how human the rest looks (an average alone lets one faked signal hide another).
    veto = min(0.3 + 0.7 * parts["speed"][1], 0.3 + 0.7 * parts["smoothness"][1])
    if mode == "jump":  # the server's ball barely near the ring = the cursor wasn't playing this game
        veto = min(veto, 0.3 + 0.7 * ramp(on_target, 0.10, 0.25))
    human_score = average * veto

    # environment red flags (webdriver, software GPU, virtual camera, emulator-still motion) — cheap
    # to spoof, but they catch lazy attackers. Any flag → heavy penalty. See env.py.
    env_flags, env_signals = env_check(telemetry)
    if env_flags:
        human_score *= 0.3
    return {
        "human_score": human_score,
        "reaction_ms": mean_rt,
        "reaction_cv": cv,
        "exploration": explore,
        "corrections": corrections,
        **({"smoothness": smoothness} if smoothness is not None else {}),
        **env_signals,
        **signals,
    }
