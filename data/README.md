# data/ — our own game recordings (for recalibrating the scorers)

Real people playing our 5 games, one JSON per round, all in the same format, so one command
re-scores everything with the current scorers.

```
data/
  recordings/
    p3-phone/   50 rounds on the demo phone (Samsung SM-A566B, app → "Demo: play our games")
    p1/         P1's rounds — put your "Save recording" files here
    <tag>/      anyone else: one folder per person/device
  snapshots/    the demo phone's trust inputs when its rounds were exported
```

## Format: `oroboros-recording/1` (one round per file)

`format, tag, kind, seed, challenge_id, player, recorded_at, user_agent, verdict, human_score,
signals, events` — `kind` is `tilt-ball | sword | rune | zone | light`; `verdict`/`human_score`/`signals`
are what the server said **at the time**; `events` is the full telemetry (`frame`, `hand` landmarks,
`motion` accelerometer + gyroscope, `env` flags). See `.claude/skills/telemetry-format/SKILL.md`.
Hand points and game frames only — never video. `tag` = a role/nickname, never a real name.

## Adding rounds

- **Laptop/phone browser:** https://oroboros.taila0b243.ts.net/ → a game → *Prove you're human ✋* →
  play → **Save recording ⬇** (type your tag, e.g. `p1`). Move the files to `recordings/<tag>/`.
- **The app (Android):** Home → *Demo: play our games* → play → *Export JSON to laptop*
  (`adb reverse tcp:8799 tcp:8799` + `python mobile/scripts/receive_log.py`). That export is one file
  with all rounds + a snapshot; split it into recordings like `p3-phone/` (ask P3, a few lines of Python).

## Re-score a folder with the current scorers

```
cd backend && .venv/Scripts/python -m scripts.rescore ../data/recordings/p3-phone     # Windows
cd backend && .venv/bin/python -m scripts.rescore ../data/recordings/p1              # Mac
```
Prints the verdict then vs now per round + a summary.

## Known about `p3-phone/` (2026-12-06)

- 40 human / 7 unsure / 3 bot — all bot + 6 unsure are **Find the zone** (thresholds were set from
  simulations): `lag_ms` 50–67 ms on real hands hits the "reacts too fast" veto; `follow` 0.60–0.69 → unsure.
  **Tuned since** on the phone rounds (`data/splits.json`, guard: `backend/tests/test_real_recordings.py`):
  zone `follow` ≥ 0.57 (was 0.7), speed ramp 20–45 ms (was 60–130) → all 14 phone zone rounds `human`;
  rune power-law ramp 0.08–0.13 (was 0.08–0.18) → all 11 phone rune rounds `human`.
- `motion` is empty in the first round after a game is opened from the app's list (Android sends
  motion to a page only after a tap on it; the list starts the game without one). "Play again" rounds have it.
- The rounds were played **without** the device token, so they never counted for the phone's trust.
