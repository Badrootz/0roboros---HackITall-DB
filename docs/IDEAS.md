# Ideas

> Living doc. Written the night before, **before** we saw the full brief. Expect most of this to change.
> Move things between sections freely; record anything we commit to in `DECISIONS.md`.

## Built so far

- **tilt-ball demo** (`frontend/src/games/tilt-ball/`, `backend/app/scoring/tilt_ball.py`): 7 seeded gusts in ~21 s (5 in ~16 s before 2026-12-06); since 12-06 the ring also jumps on gusts 2, 4, 6.
  Score = reaction delay + its variability + hand-like vs white-noise motion + "too perfect" penalty,
  with bonuses for corrections after a gust and exploring at the start. Inhuman speed or white-noise
  jitter veto the score. Simulated: perfect bot → bot, sneaky bot → bot, crude human models → human
  (`cd backend && .venv/bin/python -m tests.sim_tilt_ball`). **Thresholds are untested on real people.**

- **camera hand control** (`frontend/src/lib/hand.ts`): MediaPipe Hand Landmarker on device. Palm =
  a cursor tied to the ball by a string (pulls only when taut; was a weak magnet until 12-06) (joystick/tilt felt chaotic in testing). Model preloads on page open. Camera is the only input (no fallback). Raw 21-point
  landmarks are recorded as `hand` telemetry but **not scored yet** (finger tremor etc. = next step).
  Env checks: webdriver, software GPU, virtual camera → score × 0.3.

## Current direction

See `PLAN.md`: hidden trust factor built by the 0roboros Android app (games + routine + people met),
QR verification for sites, tarpit for bots. The game ideas below feed the "games" part of the trust factor.

## Earlier direction (games only)

**"We don't check if you got it right — we check how you got it wrong."**

AI can reproduce almost any *output* a human makes (images, text, even singing). What's harder to fake
is the *process*: motor noise, reaction delays, overshoot-and-correct, irregular timing.
So the CAPTCHA is a short mini-game, and the score comes from **how** you play, not the result.

- **Closed-loop challenge**: e.g. tilt-ball — keep a ball on target while the server injects random
  "wind" gusts. Humans react ~150–300 ms late, overshoot, correct in small steps. Scripted/PID bots
  react instantly or with a constant lag and move too smoothly.
- **Device-aware**: phone → tilt with gyroscope; desktop → drag/tilt the card with the mouse.
  Same game, same telemetry format, different input.
- **Rotating games**: rules change daily, parameters per session (server seed), so solvers can't
  be trained on a fixed puzzle.
- **Demo**: run our own bots live (`bots/`) — they fail, a human from the jury passes.

## Parked (maybe)

- **Hum-back melody**: hear 4 random notes, hum them back; score pitch contour (scoops, vibrato,
  onset timing). Replay-proof. Concerns: voice = biometric data (GDPR), noisy rooms, accessibility.
- **Quick-draw**: "draw a cat in 5 s", score stroke dynamics (speed, hesitation), not the drawing.
- **Sing a song, accept 20–70% phonetic accuracy** → replaced by hum-back: a fixed accuracy band is
  easy for a bot to hit on purpose, and a recording beats a known song.

## Rejected (and why)

- Godot for games — heavy web export, slow load, awkward telemetry. Canvas instead.
- Installing big Claude toolkits (ECC) — too much surface area for 24 h.

## Open questions

- What exactly does the brief ask for? Pitch-only vs. working product?
- Is pre-written code allowed? (Check rules before using anything here beyond the skeleton.)
- Banking angle: fraud / account takeover, accessibility fallback, privacy (process on device, no raw audio).
- How do we answer "can't a bot just add noise?" → raises attacker cost; combine several signals.
