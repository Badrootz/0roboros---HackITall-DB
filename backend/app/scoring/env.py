"""Environment checks shared by every game scorer (tilt-ball, sword, rune).

- `env` event (camera mode): webdriver / software GPU / virtual camera → one flag per `true` value.
- `motion` events (phone accelerometer, ~30 Hz, see frontend/src/lib/telemetry.ts): a real phone is
  never perfectly still — sensor noise alone moves |a| by ~0.01-0.05 m/s², even lying on a table.
  An emulator sends a constant vector (often exactly standard gravity). Static motion → one flag.
  Noisy motion is only recorded as a signal (no bonus), and no motion (desktop web) is neutral —
  a real phone must never be penalised.
"""

import math

import numpy as np

from ..models import TelemetryEvent

MOTION_MIN_EVENTS = 60  # ~2 s at 30 Hz; fewer → can't tell
MOTION_STATIC_STD = 0.005  # m/s²; std(|a|) below this = no sensor noise at all
STANDARD_GRAVITY = 9.80665
ROUNDING = 0.0006  # the browser rounds ax/ay/az to 3 decimals, so "exactly g" arrives as ~9.807


def env_check(telemetry: list[TelemetryEvent]) -> tuple[int, dict[str, float]]:
    """→ (number of red flags, extra signals). Any flag multiplies the human score by 0.3 (once)."""
    env = next((e.data for e in telemetry if e.type == "env"), {})
    flags = sum(1 for v in env.values() if v is True)
    signals: dict[str, float] = {}

    acc = [
        math.hypot(float(e.data["ax"]), float(e.data["ay"]), float(e.data["az"]))
        for e in telemetry
        if e.type == "motion" and all(k in e.data for k in ("ax", "ay", "az"))
    ]
    if len(acc) >= MOTION_MIN_EVENTS:
        a = np.array(acc)
        noise = float(np.std(a))
        exactly_g = bool(np.all(np.abs(a - STANDARD_GRAVITY) < ROUNDING))
        if noise < MOTION_STATIC_STD or exactly_g:
            flags += 1
            signals["motion_static"] = 1.0
        else:
            signals["motion_noise"] = noise
    if flags:
        signals["env_flags"] = float(flags)
    return flags, signals
