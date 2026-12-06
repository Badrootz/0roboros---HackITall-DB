---
name: telemetry-format
description: The data contract between games and scoring in this repo — telemetry event types, units, and how to add or tune scoring signals. Use when recording new input types, changing API models, writing a scorer, or debugging why something scores as human/bot.
---

# Telemetry format & scoring

Source of truth: `backend/app/models.py` (Python) mirrored by `frontend/src/lib/api.ts` (TS).
**Change both in the same commit.** If they've drifted from this file, the code wins — update this file.

## Event
```json
{ "t": 1234, "type": "pointer", "data": { "x": 120.5, "y": 88.0 } }
```
- `t`: integer ms since challenge start (`performance.now()` based, not wall clock)
- `data`: flat dict of numbers/strings/bools only — no nesting

## Event types (extend as needed, keep raw)
| type | data | source |
|---|---|---|
| `pointer` | `x, y` (CSS px), optional `down` | pointermove / pointerdown / pointerup |
| `orientation` | `alpha, beta, gamma` (deg) | `deviceorientation` |
| `motion` | `ax, ay, az` (m/s², incl. gravity), optional `rx, ry, rz` (gyroscope, deg/s) — ~30 Hz, recorded automatically by `createRecorder` in every game; none on desktops. Scored by `app/scoring/env.py` (every game): ≥ 60 events with std(\|a\|) < 0.005 m/s² or \|a\| always = 9.80665 → `motion_static` + `env_flags` (emulator); otherwise only `motion_noise` (std of \|a\|, no score change); no events → neutral | `devicemotion` |
| `key` | `key, down` | keydown / keyup |
| `game` | game-specific state the scorer needs, e.g. `ballX, targetX, gust` | the game loop |
| `frame` | tilt-ball: `bx, by` ball, `ux, uy` cursor/tilt, `tx, ty` ring centre (moves on jumps; absent in pre-12-06 recordings) · sword: `ux` sheath x, `sx` sword x (9 = none) — per animation frame · zone: `ux, uy` cursor, `bx, by` ball (arena units), `in` 0/1 — one per fixed 60 Hz tick; the zone centre is never sent (the server rebuilds it from the seed) | game loops |
| `hand` | `x0..x20, y0..y20` (21 hand landmarks, 0..1 of the camera frame) | `lib/hand.ts` |
| `env` | `webdriver, software_gpu, virtual_camera` (bools) | once at game start |

Record raw input; don't pre-compute features in the browser (except audio — see below).
Cap: 20 000 events per verify. Downsample at ~60 Hz if needed.

## Scoring
- Scorer per kind in `backend/app/scoring/<kind>.py`, registered in `SCORERS`; fallback is `baseline.py`.
- Return `human_score` in 0..1 plus **named signals** (they're shown in the demo, so name them for humans:
  `reaction_ms`, `overshoot_ratio`, `timing_jitter`).
- Verdict bands: ≥ 0.7 human, ≤ 0.3 bot, else unsure (in `scoring/__init__.py`).
- Prefer several weak signals combined over one strong rule — any single rule is easy for a bot to fake.
- Thresholds are guesses until tuned: record a few real human runs + bot runs and print the signals.

## Privacy
Audio/video: extract features on device (pitch contour, onsets) and send only those. Never send or store raw media.
