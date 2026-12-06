# Scorer calibration — real people vs bots

2026-12-06, P1. Every number below is printed by `cd backend && .venv/bin/python -m scripts.report_charts`
(which also draws the charts in `img/calibration/`). Verdict bands: **human ≥ 0.7 · unsure · bot ≤ 0.3**.
In a bank session, *unsure* means "play one more game", so a real person scored unsure is a failure we want to avoid.

## What we measured

| | rounds | used for |
|---|---|---|
| **Phone app** (P3, Samsung SM-A566B, the app's WebView) | 50: tilt-ball 7 · sword 7 · rune 11 · light 11 · zone 14 | tuning + test |
| **Laptop browser** (P1, Safari, webcam) | 25: 5 per game | reference only — the app is the product |
| **Simulated bots** (`backend/tests/`) | 420: 30 runs per bot type, 2 per game (rune: 4, light: 3, zone: 3) | must stay bot |
| **Replay attack**: a real round re-sent for another challenge | 700: each real zone / rune round on 20 other seeds | must not pass |

**Split, so we never grade on the rounds we tuned on:** per game, the phone rounds sorted by file name; every
third goes to **holdout** (14 rounds), the rest is **calibration** (36). Thresholds were chosen looking at
calibration only; holdout was scored once, afterwards (`data/splits.json`).
"Before" = the verdict the server gave when the round was played; "after" = the same round re-scored now.

![Real people on the phone app: verdict before → after tuning](img/calibration/before_after.png)

## Results per game (human / unsure / bot)

Bot rows are identical before and after unless marked.

### Find the zone — keep a ball in a patch that only motion reveals ([chart](img/calibration/zone.png))
| | before | after |
|---|---|---|
| phone, calibration (10) | 2 / 5 / 3 | **10 / 0 / 0** |
| phone, holdout (4) | 3 / 1 / 0 | **4 / 0 / 0** |
| laptop (5, not tuned on) | 0 / 4 / 1 | 3 / 2 / 0 |
| bots: reads the path · fixed delay · delay + jitter (30 each) | bot 30 · 30 · 30 | same |
| real round replayed on another seed (380) | 0 / 313 / 67 | **1** / 314 / 65 |

Changed: **`follow` minimum 0.70 → 0.57** — real people follow the zone's shape at 0.59–0.81 on the phone (the
simulated people we started from were at 0.86+). **"Too fast" lag 60–130 → 20–45 ms** — 4 real rounds trailed by
50–67 ms and were called bots; the bot that reads the path trails by exactly 0.

### Rune — trace a shape in the air ([chart](img/calibration/rune.png))
| | before | after |
|---|---|---|
| phone, calibration (8) | 7 / 1 / 0 | **8 / 0 / 0** |
| phone, holdout (3) | 3 / 0 / 0 | 3 / 0 / 0 |
| laptop (5) | 4 / 1 / 0 | 5 / 0 / 0 |
| bots: constant speed · knows the curve law (60 each, 30 + 13 fps) | bot 60 · 60 | same |
| real round replayed on another seed (320) | 24 / 296 / 0 | **28** / 292 / 0 |

Changed: **curve slow-down needed for full credit 0.18 → 0.13** — real phone players slow down by 0.14–0.28;
the bots are caught by how they move, not by this number.

### Ring in the wind (tilt-ball), Sword, Light check — no change needed
| | Ring in the wind | Sword | Light check |
|---|---|---|---|
| phone, calibration | 5 / 0 / 0 | 5 / 0 / 0 | 8 / 0 / 0 |
| phone, holdout | 2 / 0 / 0 | 2 / 0 / 0 | 3 / 0 / 0 |
| laptop | 5 / 0 / 0 | 5 / 0 / 0 | 5 / 0 / 0 |
| bots (30 each) | perfect: bot 30 · delay + jitter: bot 29, unsure 1 | perfect: bot 30 · delay + jitter: bot 30 | photo: bot 30 · replayed session: bot 27, unsure 3 · signs without reflection: bot 23, unsure 7 |

Replays of another challenge are already blocked in tilt-ball and sword: every frame must match this challenge's
seed (`docs/RED-TEAM.md`, fix 5: 30 of 30 replays → bot). Charts: [tilt-ball](img/calibration/tilt-ball.png) ·
[sword](img/calibration/sword.png) · [light](img/calibration/light.png).

## What tells a person from a bot (measured ranges)

- **Ring in the wind:** people react **575–850 ms** after a gust (phone), unevenly (spread 19–54 %), and the hand
  flows from frame to frame (smoothness 0.89–0.92). The perfect bot reacts in **35–46 ms**; the bot with a built-in
  delay (194–338 ms) gives itself away with jittery, random motion (smoothness 0.03–0.35).
- **Sword:** people start moving **538–784 ms** after a sword appears and turn **594–674 ms** after a feint. The
  perfect bot: 66–77 ms and 81–101 ms. The delayed bot looks human on timing (269–350 ms) but its motion is
  random noise (smoothness ≤ 0.08; people ≥ 0.67).
- **Rune:** people slow down in curves without noticing (−0.14 to −0.28 on the phone) and drift off the line and
  back smoothly (0.84–0.99). A constant-speed bot barely slows down (−0.01 to −0.19) and keeps an even speed
  (variation ≤ 16 %, people 27–88 %); a bot that knows the curve law still shakes at random (≤ 0.26).
- **Light check:** a real face picks up the screen's secret colour sequence: z **5.1–6.6** on the phone,
  7.5–11.2 on the laptop. A photo, a replayed session or a bot that only makes the hand signs: **z ≤ 3.52**.
- **Find the zone:** people follow the shape of the zone's path (0.59–0.81) with a delay that keeps changing
  (variation 0.27–1.09). The bot that reads the path trails by 0 ms with no variation, the fixed-delay bot has no
  variation, the delayed bot with noise moves at random (smoothness ≤ −0.09; people ≥ 0.86).

## Honest limits

- **Small sample: 2 people, 1 phone model, 75 rounds.** The holdout is rounds we didn't tune on, not new people.
  The next step is more players (the jury included) — the regression test `backend/tests/test_real_recordings.py`
  keeps every recorded phone round `human` as thresholds move.
- **Our bots are our own simulations.** An attacker who writes a better human model passes: in our red team, an
  API script using the human models published in `backend/tests/` got 21 of 24 €500 transfers approved
  (`docs/RED-TEAM.md`, 10d). The scorers judge *behaviour*; proving the data comes from a real camera on a real
  phone needs hardware attestation (roadmap).
- **What we could not separate:**
  - *Find the zone* replays: a real round re-sent for another challenge reaches `follow` 0.63, and real people go
    down to 0.59 — **1 of 380** replays scored human.
  - *Rune* replays: the seed often draws the same shape again, so an old drawing still fits — **28 of 320** scored
    human (24 before the change).
  - *Light check* with a modified app that invents the skin colours (`docs/RED-TEAM.md`, 10b) — out of reach of
    any scorer; attestation again.
- **Laptop webcams are not tuned on:** Find the zone gives 3 of 5 human there (2 unsure); the other games 20 of 20.
- **Games left out of the rotation: none.** All 5 games are in the default rotation (`OROBOROS_KINDS`); the
  3-game tutorial is tilt-ball → sword → rune. For a live demo the server can be limited to the safest games
  (`OROBOROS_KINDS=tilt-ball,sword`).

## Slide lines

1. On 50 real rounds in our phone app, **80 % were judged human before calibration — 100 % after.**
2. On the **14 rounds we held back** from tuning, **14 of 14** scored human (13 before).
3. **0 of 420** simulated bot runs passed as human — before or after calibration.
4. People react **538–850 ms** after a gust or a falling sword, unevenly; our perfect bots react in **35–77 ms**.
5. A photo or replayed video doesn't reflect our secret screen colours: **z ≤ 3.52**, against **≥ 5.1** for a real face.
