"""Generic placeholder scorer. Thresholds are guesses — tune them on real recordings."""

import numpy as np

from ..models import Challenge, TelemetryEvent


def baseline(challenge: Challenge, telemetry: list[TelemetryEvent]) -> dict[str, float]:
    if len(telemetry) < 5:
        return {"human_score": 0.0, "events": float(len(telemetry))}

    t = np.array([e.t for e in telemetry], dtype=float)
    dt = np.diff(t)
    # Humans/browsers produce irregular event timing; scripts are often perfectly periodic.
    timing_jitter = float(np.std(dt) / (np.mean(dt) + 1e-9))

    human_score = 0.5 + 0.5 * np.tanh(5 * (timing_jitter - 0.15))
    return {
        "human_score": float(human_score),
        "events": float(len(telemetry)),
        "duration_ms": float(t[-1] - t[0]),
        "timing_jitter": timing_jitter,
    }
