---
name: add-challenge
description: Scaffold a new CAPTCHA mini-game / challenge end to end in this repo (canvas game in frontend, scorer in backend, bot to attack it). Use when the user asks to add, build or prototype a new challenge, game or "captcha type".
---

# Add a challenge

Goal: a playable challenge in < 1 hour that produces telemetry the backend can score. Ugly is fine.
If the repo layout differs from below, follow the repo and update this file.

## 1. Agree on three things first (one line each)
- **kind**: kebab-case id, e.g. `tilt-ball`
- **what the human does** (10–20 s max, hand in front of the phone camera)
- **which human signal it exposes**: reaction delay, overshoot/correction, tremor, timing irregularity, stroke dynamics…
  The score must come from *how* they play, not whether they win.

## 2. Frontend — `frontend/src/games/<kind>/`
- `Game.tsx`: fetch `api.newChallenge(kind)`, derive all randomness from `challenge.seed`
  (small seeded PRNG like mulberry32 — never `Math.random()`).
- Draw on `<canvas>` with `requestAnimationFrame`. Positions/answers never go into the DOM.
- Input: phone → `deviceorientation` (call `requestMotionPermission()` from a button tap first);
  desktop → pointer events. Same game, both inputs.
- Record raw input with `createRecorder()` (`lib/telemetry.ts`); see the `telemetry-format` skill for event types.
- On finish: `api.verify(challenge.id, rec.events())` and show the verdict + top `signals`.
- Register it so `/play` can run it (the Android app opens `/play?session=…` in a WebView and the backend's
  `claim` response says which `challenge_kind` to play) — see `docs/API.md` for the WebView messages.
- Input is the **camera hand cursor** (`lib/hand.ts`, magnet control like tilt-ball). Mouse/tilt only behind `?dev`.

## 3. Backend — `backend/app/scoring/<kind>.py`
- `def score_<kind>(challenge, telemetry) -> dict[str, float]` returning `human_score` (0..1) plus named signals.
- Re-derive the same seeded events (e.g. gust times) to measure the human's *response* to them.
- Register: `SCORERS["<kind>"] = score_<kind>` in `scoring/__init__.py`.
- Add a test in `backend/tests/` with one human-like and one bot-like telemetry list.

## 4. Attack it
Add or adapt a bot in `bots/` that plays it badly-but-perfectly (straight lines, constant delay).
It should score `bot`. Then run the `red-team-captcha` skill.

## 5. Check
`make test`, then try it on a phone through `make tunnel`. Add one line to `docs/DECISIONS.md` if it's a keeper.
