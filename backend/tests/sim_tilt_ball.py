"""Offline simulator for tilt-ball: same physics as world.ts, pluggable players.

Lets us check the scorer separates a (crude) human model from bots without touching a phone.
Run directly for a table:  .venv/bin/python -m tests.sim_tilt_ball
"""

import math
import random

from app.models import Challenge, TelemetryEvent
import app.scoring.tilt_ball as tb
from app.scoring.tilt_ball import gust_schedule, target_spots, wind_dirs

ACCEL, FRICTION, BALL_R = 2.2, 2.5, 0.06
ROPE_LEN, ROPE_K = 0.3, 3  # = world.ts ropeForce
KP, KD = 3.0, 1.0


def clamp(v):
    return max(-1.0, min(1.0, v))


def perfect_bot(rng):
    def ctrl(hist, t):
        _, x, y, vx, vy, tx, ty = hist[-1]
        return clamp(tx - KP * (x - tx) - KD * vx), clamp(ty - KP * (y - ty) - KD * vy)

    return ctrl


def delayed(hist, t, delay):
    for row in reversed(hist):
        if row[0] <= t - delay:
            return row
    return hist[0]


def sneaky_bot(rng, delay=250, noise=0.06, kp=1.5, kd=0.6):
    def ctrl(hist, t):
        _, x, y, vx, vy, tx, ty = delayed(hist, t, delay)  # sees ball AND ring late
        return clamp(tx - KP * (x - tx) - KD * vx + rng.gauss(0, noise)), clamp(
            ty - KP * (y - ty) - KD * vy + rng.gauss(0, noise)
        )

    return ctrl


def human_model(rng, explores=True):
    """Crude human: perceives the ball with a delay that wanders (160-450 ms), corrects with
    imperfect gains, smooth-but-laggy hand, a bit of tremor. Optionally pokes the controls
    around at the start to learn them ("first sight")."""
    st = {"delay": 260.0, "next": 0.0, "gain": 1.0, "u": (0.0, 0.0)}
    poke_until = rng.uniform(1200, 2800) if explores else 0
    poke_f, poke_a, poke_ang = rng.uniform(0.7, 1.5), rng.uniform(0.25, 0.5), rng.uniform(0, 6.28)

    def ctrl(hist, t):
        if t >= st["next"]:
            st["delay"] = min(450, max(160, rng.gauss(270, 80)))
            st["gain"] = rng.uniform(0.7, 1.4)
            st["next"] = t + rng.uniform(250, 600)
        _, x, y, vx, vy, rx, ry = delayed(hist, t, st["delay"])
        k = st["gain"]
        tx = clamp(rx - 2.5 * k * (x - rx) - 0.6 * k * vx)
        ty = clamp(ry - 2.5 * k * (y - ry) - 0.6 * k * vy)
        if t < poke_until:
            w = poke_a * math.sin(2 * math.pi * poke_f * t / 1000)
            tx, ty = clamp(tx + w * math.cos(poke_ang)), clamp(ty + w * math.sin(poke_ang))
        ux, uy = st["u"]
        a = 0.2  # hand lag
        ux += a * (tx - ux) + rng.gauss(0, 0.02)
        uy += a * (ty - uy) + rng.gauss(0, 0.02)
        st["u"] = (clamp(ux), clamp(uy))
        return st["u"]

    return ctrl


def idle(rng):
    return lambda hist, t: (0.0, 0.0)


PLAYERS = {
    "human": human_model,
    "calm_human": lambda rng: human_model(rng, explores=False),
    "bot": perfect_bot,
    "sneaky": sneaky_bot,
    "idle": idle,
}


def simulate(
    seed: int, player: str, rng_seed: int = 0, magnet: bool = True
) -> list[TelemetryEvent]:
    """magnet=True: controller outputs a cursor tied to the ball by a rope (camera/mouse).
    magnet=False: controller output is the tilt itself (phone)."""
    rng = random.Random(rng_seed)
    gusts, duration = gust_schedule(seed)
    spots = target_spots(gusts)  # the ring jumps on every JUMP_EVERY-th event (= world.ts targetAt)
    dirs = wind_dirs(gusts)
    ctrl = PLAYERS[player](rng)
    x = y = vx = vy = 0.0
    tgt = (0.0, 0.0)
    t, hist, events = 0.0, [(0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0)], []
    while t < duration:
        dt_ms = rng.gauss(16.7, 1.5)
        t += dt_ms
        dt = min(dt_ms / 1000, 0.05)
        for g, p in zip(gusts, spots):
            if t >= g["t"]:
                tgt = p
        ux, uy = ctrl(hist, t)
        fx, fy = ux, uy
        if magnet:  # rope: pulls only while taut (ball farther than ROPE_LEN from the cursor)
            dx, dy = ux - x, uy - y
            d = math.hypot(dx, dy)
            k = ROPE_K * (d - ROPE_LEN) / d if d > ROPE_LEN else 0.0
            fx, fy = k * dx, k * dy
            m = math.hypot(fx, fy)
            if m > 1:
                fx, fy = fx / m, fy / m
        gx = gy = 0.0
        for i, (g, (dx, dy)) in enumerate(zip(gusts, dirs)):  # = windAt in world.ts
            if g["t"] <= t < g["t"] + g["dur"]:
                k = tb.JUMP_WIND if tb.is_jump(i) else tb.GUST_ACCEL
                gx, gy = dx * k, dy * k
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
        hist.append((t, x, y, vx, vy, tgt[0], tgt[1]))
        events.append(
            TelemetryEvent(
                t=round(t),
                type="frame",
                data={
                    "bx": round(x, 3), "by": round(y, 3), "ux": round(ux, 3), "uy": round(uy, 3),
                    "tx": round(tgt[0], 3), "ty": round(tgt[1], 3),
                },
            )
        )
    return events


def challenge(seed: int) -> Challenge:
    from datetime import UTC, datetime

    return Challenge(id="sim", kind="tilt-ball", seed=seed, expires_at=datetime.now(UTC))


if __name__ == "__main__":
    from app.scoring import score

    for player in PLAYERS:
        rows = [score(challenge(s), simulate(s, player, rng_seed=s)) for s in range(20)]
        verdicts = {v: sum(r.verdict == v for r in rows) for v in ("human", "unsure", "bot")}
        avg = sum(r.human_score for r in rows) / len(rows)
        ex = {k: round(v, 2) for k, v in rows[0].signals.items()}
        print(f"{player:7s} avg={avg:.2f} {verdicts}  e.g. {ex}")
