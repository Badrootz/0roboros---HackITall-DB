# Red team — part 1: the rules (Q14)

2026-12-06, P1. Local backend on a throwaway DB (`OROBOROS_DB`), never the shared URL. Every attack is a script in
`bots/` — re-run after each fix:

```bash
cd backend && OROBOROS_DB=/tmp/rt.db .venv/bin/uvicorn app.main:app --port 8011   # terminal 1
backend/.venv/bin/python bots/rt1_api_bypass.py      # rt2_replay · rt7_session_abuse (--slow: 2-min expiry) · rt8_trust_farm · rt9_tarpit_leaks
```

Scope: attacks that test **rules**, not scorer thresholds. 3–4 (synthetic players) wait for the human dataset (Q23);
6 (AI agents) is argued below instead of run.

**In one line:** the session/tarpit protocol holds (claims, tokens, sites, timing all blocked). The big hole — a bot
asking for `kind=baseline` got a real `allowed` without playing, and the same trick farmed trust — is **fixed**
(fix 1). **Replaying a real person's recording** passed about 1 time in 3 — now a replay from another challenge
is a sure bot and gets tarpitted (fix 5). Biggest open ones: the free scoring oracle, `/api/judge` without a key and
the QR relay.

## Results

✅ = blocked · ❌ = got through · numbers after fix 1 unless marked "before"

| # | attack | result | what it costs the attacker | cheapest fix | fixed? |
|---|---|---|---|---|---|
| 1 | verify an unknown / already used challenge id | ✅ `410` | — | — | — |
| 1 | parked cursor on the real tilt-ball | ✅ `unsure` 0.50 → session `denied` | — | — | — |
| 1 | **session: the server asked for `tilt-ball`, the bot fetches `kind=baseline`** (that scorer only looks at timing jitter) and posts random events | before: ❌ siteverify **`allowed`**, no game played · now ✅ `400` "this session's game is tilt-ball" | was: 3 HTTP calls | the session's game is the server's (`s.challenge_kind`), another `kind` → `400`; without a session only real game kinds (`baseline` / unknown → `400`) | ✅ fix 1 |
| 1 | session: verify with a challenge fetched *without* the session + `session_id` | before: ❌ `allowed` · now ✅ `400` | was: 3 HTTP calls | with a `session_id` the challenge must have been issued for that session | ✅ fix 1 |
| 1 | free scoring oracle: `/api/verify` without a session returns `human_score` + all signals, no token, unlimited | ❌ | nothing — tune a bot offline against our own scorer | return the verdict only in demo mode (`OROBOROS_DEMO=1`, needed by `/`); otherwise `{"ok": true}` like sessions | no |
| 2 | **naive replay** of a real human recording (`backend/tests/real_games`) on a new challenge | before: ❌ `human` in 0–5 of 6 new challenges per recording; in a session ~1 try in 3 ends `allowed`, a `denied` → just retry · now ✅ `bot` in 30 of 30, in a session **`tarpit`** 15 of 15 (the bot sees success, learns nothing) | was: one recording of a real person + a few retries | the frames must belong to *this* seed: tilt-ball `tx, ty` = `target_track(seed)`, sword `sx` = `sword_track(seed)` (≥ 90% of frames; real recordings match 100%, another seed ~33%); missing fields count as wrong (`tests/test_replay.py`) | ✅ fix 5 |
| 2 | seed-aware splice: the challenge hands out its `seed` and the game code is public, so the human's reactions are cut and rotated onto the new gusts | before: ❌ `human` in 1–3 of 6, `on_target` 1.00 from the fake ball · now: ❌ `human` in 0–2 of 6 (jury1 1, jury2 0, p01 2) — the server re-simulates the ball from the cursor (honest browsers drift ≤ 0.001), so `on_target` is the real 0.04–0.40; < 0.25 vetoes | a day of scripting + one real recording, reusable | honest limit; per-device consistency (Q12) + more real data (Q23) | partly (fix 5) |
| 7 | claim without a token / twice / by a second phone | ✅ `401` / `409` / `409` | — | — | — |
| 7 | phone B fetches or submits the game of A's session; submit it with no token | ✅ `403` / `403` / `401` | — | — | — |
| 7 | new game on an already decided session | ✅ `409` | — | — | — |
| 7 | lumen-bank's key reads a session of site `shop`; siteverify without a key | ✅ `403` / `401` | — | — | — |
| 7 | one verification for two bank transfers; verified for €40, transfer €4000 | ✅ `409` / `400` | — | — | — |
| 7 | claim an expired session (2-min TTL, `--slow`) | ✅ `410` | — | — | — |
| 7 | **relay**: a phishing page shows the bank's QR to a real person ("scan to log in") — the phone approves without ever seeing site, action or amount (claim answers only `decision`, `challenge_kind`) | ❌ a real human approves a €4000 transfer | a phishing page and a victim | claim (or a `GET` for the device) returns `site, action, amount`; the app shows "Lumen Bank — transfer €4000" before the biometric. Contract change + P3 screen | no |
| 7 | create a `lumen-bank` session without the site's key | ❌ `200` (harmless alone: siteverify needs the key, the bank checks the amount — but it feeds the relay) | — | `POST /api/sessions` with the site key, from the bank's server (P2: `/bank` would call its own server) | no |
| 8 | emulator (frozen accelerometer) on the real game | ✅ trust 18 — **but not because of the motion check**: a non-reacting game returns `unsure` early, before `env_check` runs, so `env_flags` is never set | — | run `env_check` before the early returns in all 3 scorers | no |
| 8 | emulator farm whose games are `kind=baseline` (attack 1) | before: ❌ trust 82, €500 → `allow` · now ✅ `baseline` refused, real game → trust 61, `challenge` | — | fix 1 | ✅ fix 1 |
| 8 | the phone honestly reports mocked GPS | ✅ trust 15 (×0.3 penalty) | — | — | — |
| 8 | **lying phone**: `mocked_samples: 0`, a whole week of location posted on day 0, 10 scripted games | before (`baseline` games): ❌ trust 80, €500 → `allow` · now ✅ trust 61, every claim → `challenge` | a modified app / API script | fix 1; still worth it: location only for today/yesterday (no back-fill — a week of routine takes a week) | ✅ fix 1 |
| 8 | 3 farm phones created within an hour that only see each other | before: ❌ trust 80 · now ✅ trust 61, `challenge` — but the "suspicious" flag still changes nothing on day 0 (the `people` part weighs 0 during the 14-day grace) | 3 phones / tokens | a suspicious farm is never graced: full `people` weight or ×0.3 | partly (fix 1) |
| 8 | 2 farm phones (below the 3-phone rule) | before: ❌ trust 80 · now ✅ trust 61, `challenge` | 2 phones | fix 1; by design not flagged (2 friends who installed together) | ✅ fix 1 |
| 8 | **click farm**: a real person plays the games, the phone lies about GPS | ❌ trust 80, €500 → `allow` | a paid human + a modified app | honest limit (attestation, parked) | — |
| 9 | verify answer, public session status, claim answer: tarpit vs real success | ✅ identical (`{"ok": true}`, `shown_as: success`, `challenge`) | — | — | — |
| 9 | timing, 15 sessions each | ✅ claim 283±10 vs 280±9 ms, verify 288±12 vs 282±12 ms | — | — | — |
| 9 | **`GET /api/judge/devices`, no auth**: the bot sees its own sessions as `tarpit` and its trust (8) | ❌ | 1 GET | judge endpoints need a key (`OROBOROS_JUDGE_KEY`, sent by `/judge`) or only answer on localhost | no |
| 9 | demo bank: `/demo-bank/transfer` returns `real: "blocked_for_review"`, `/demo-bank/balance` doesn't move | ❌ (demo panel by design, Q3) | — | for the demo: keep it, say so. A real bank never sends `real` to the browser | — |
| 9 | tutorial game (no session, device token) tells the bot its verdict (`bot 0.0`) | ❌ the bot knows it was caught | 1 game | same as the oracle fix: verdict only in demo mode | no |

**Totals (got through):** before → after fix 1: API bypass 5/8 → 1/8 · replay 11/13 → 2/13 after fix 5 (measured as
"passes at least once in 6 tries"; the 2 are seed-aware splices) · session abuse 2/14 → 2/14 · trust farming 4/6 → 1/7 (the click farm, added after the fix) ·
tarpit leaks 3/8 → 3/8.

**Fix order (cheapest × biggest):**
1. ✅ Lock the game kind in sessions + require the challenge to be linked to the session, drop `baseline` as a client
   kind (`routers/challenges.py`, tests in `test_flow.py`).
2. Judge endpoints behind a key (P2's `/judge` sends it). ~5 lines + P2.
3. `env_check` before the early returns (3 scorers).
4. Verdict only in demo mode (oracle + tutorial leak).
5. ✅ Replay: frames must match the seed (`tx, ty` / `sx`) + server-side ball (`scoring/tilt_ball.py`, `sword.py`,
   tests in `test_replay.py`). **The likeliest jury question.**
6. Farm: no grace for a suspicious cluster; location only for today/yesterday.
7. Relay: show site/action/amount on the phone (contract + P3).

## On stage: the bot that thinks it won

```bash
make stage-bot            # or: backend/.venv/bin/python bots/stage_bot.py [base] [--truth] [--fast]
```

The attacker's terminal: an emulator phone claims a €4,000 Lumen Bank transfer, plays tilt-ball with a perfect
controller, sees `{"ok": true}`, the bank page turns `SUCCESS`, the transfer answers `SUCCESS` → green **BOT WINS**
box. Then show `/judge` (projector view): site saw success, really blocked, money moved €0. `TRUTH=1` prints the
bank server's view in the terminal too. Each run adds one "Bot farm · emulator" device to the demo DB
(`make reset-demo` clears it).

## 6 — AI agents (not run): the latency argument

A screenshot → model → action loop takes about **1–3 s per step** (capture, upload, inference, act). Our games are
closed loops that need answers **inside 150–500 ms**:

- tilt-ball: a gust lasts **400–700 ms**; a reaction only counts if it starts within **1200 ms**; the ring jumps
  every ~2.5 s. An agent at ≤ 1 Hz reacts after the gust is over → no reactions → `unsure`, or reactions slower
  than any human.
- sword: the sword falls in under a second; the feint changes direction mid-fall.
- An agent that wants to pass has to hand control to a fast local controller — and then it *is* a scripted bot,
  which is what attacks 3–4 measure (Q23). It also needs a camera hand: a real hand is a human, a virtual camera
  is an `env` flag.

The agent's realistic routes are not playing at all: replaying a human's recording (attack 2) or relaying a real
person (attack 7).

## Honest limits (for the pitch)

- **Self-reported signals.** GPS summaries, BLE contacts and motion come from the phone; a modified app can send
  clean numbers. We make lying cost a week of patience and several phones; proof that it's a real, unmodified phone
  is hardware attestation (Play Integrity / key attestation — parked).
- **A real human can be relayed.** Any QR / push approval can be phished ("scan to log in"). Showing what you
  approve on the phone (attack 7 fix) is the standard answer; it doesn't stop a person who approves anything.
- **Click farms pass.** Paid humans play like humans. We raise the cost per verification; we don't claim to stop them.
- **Replays of real human games:** a recording from another challenge is now a sure bot (tarpit). An attacker who
  reads the seed and the public game code can still splice real reactions onto the new gusts and sometimes pass
  (2 of 3 recordings, ≤ 2 in 6 tries). Per-device consistency (Q12) and more real data (Q23) are next.
- **Two phones that vouch for each other** are indistinguishable from two friends who installed together.
- **The tarpit buys time, it doesn't hide forever:** the account owner eventually sees the money didn't move
  (real banks call it "pending review").
- **Thresholds come from few people** (4 jury members + us; rune: one person) — Q23.

---

# Red team — part 2: the new games + a bot with no camera

2026-12-06, P2. Same setup (local backend, throwaway `OROBOROS_DB`). Script: `bots/rt10_new_games.py`.

**In one line:** the dumb bots are caught everywhere, but **a script with no phone, no camera and no hand
approved 21 of 24 €500 transfers** — it talks to the API directly and "plays" with the human models from our own
`backend/tests/` (public on GitHub). Root cause: every scorer trusts the telemetry the page sends; none of them
checks that it came from a camera (the raw hand landmarks the games already record are never read).

| # | attack | result | cheapest fix | fixed? |
|---|---|---|---|---|
| 10a | rune: constant speed / knows the 2/3 law + random shake | ✅ bot 10/10 · bot 10/10 | — | — |
| 10a | rune: knows the law **and** drifts smoothly (= `tests/test_rune.py` "human", ~30 lines) | ❌ human 10/10 | camera evidence (below) | no |
| 10a | rune: a drawing made for another seed (replayed rune) | ❌ human 1/10, unsure 9 | `human` only if ≥ 90 % of the rune was traced (real games: 99–100 %) | no |
| 10b | light: photo · replay of another session · right signs, face doesn't reflect | ✅ bot 10/10 · 10/10 · 8/10 (+2 unsure) | — | — |
| 10b | **light, forged**: reads the seed, re-creates colours + signs from the public game code, *sends* skin colours that follow them | ❌ human 10/10 | none in software: the reflection is measured on the client. It stops photos, replays and virtual-camera deepfakes **on an honest client**; a modified client needs attestation | — (limit) |
| 10c | session asks game X, bot fetches game Y (rune / light too) | ✅ `400` | — | — |
| **10d** | **API-only script, no camera, model players, fresh devices, €500** | ❌ **21/24 allowed** (tilt-ball 6/6, rune 6/6, light 6/6, sword 3/6) | 1) camera evidence: frames must come with the hand landmarks of the same camera frame, the cursor is recomputed from them on the server, the skeleton must be plausible — no landmarks → bot · 2) a device registered minutes ago never gets `allowed` for money (history first) | no |
| 10e | free scoring oracle (part 1) · `/api/judge/devices` without a key (part 1) | ❌ still open | see part 1, fixes 2 + 4 | no |

**What each fix buys:** camera evidence turns "copy our simulator" into "synthesize a believable 21-point hand for
every frame" — still possible, much more work. "No money on day 0" turns the farm into a farm that has to wait.
Neither replaces hardware attestation (Play Integrity / key attestation), which is what proves the telemetry comes
from our unmodified app on a real phone.

**Honest limits added for the pitch:**
- **Everything the phone measures, a modified client can invent.** Our games make a *naive* bot obvious and a
  *careful* one expensive; proof that the numbers come from a real camera on a real phone is attestation (roadmap).
- **The light check proves a real face in front of the screen — to an honest app.** It defeats photos, replays and
  deepfakes fed through a camera; it can't stop someone who rewrites the app and sends made-up colours.
- **Our human models are public** (`backend/tests/`): good for transparency, and a head start for an attacker —
  one more reason the server must check the raw camera data, not just the cursor.

## If we had attestation: what's left (thought experiment, not run)

Assume the roadmap item is done: Play Integrity + a hardware key signs every game, so only **our unmodified app on
a real phone with its real camera** can talk to the server — no API scripts, no modified clients. What can an AI
still do?

### The physical rig — possible on paper, extremely hard in practice

The AI can't touch the app, so it has to fool the **camera** from the outside:

```
 monitor showing a 3D hand  ──▶  📱 real phone on a stand (front camera sees the "hand")
                                    │ its screen
                                    ▼
                          🎥 a second camera films the phone's screen
                                    ▼
                          💻 computer: finds the sword / the gust → moves the rendered hand
```

Latency, step by step (estimates, **not measured**):

| step | realistic time |
|---|---|
| phone screen shows the new frame | 0–16 ms |
| webcam filming the phone gets it to the computer (webcams are slow) | 80–150 ms |
| find the sword / gust in the image | 5–20 ms |
| draw the hand — a simple 3D model (game engine) / a photoreal AI-generated hand | 5–10 ms / **hundreds of ms to seconds** |
| monitor shows it | 15–30 ms |
| **rig total before the phone's camera** | **~150–250 ms** (simple 3D hand) |

A human reacts in ~200–300 ms, so a rig with a simple 3D hand lands **right at human speed — no room to spare**;
a photoreal generated hand is far too slow for the closed-loop games. Unknowns that make it harder: whether
MediaPipe tracks a hand on a monitor (glare, moiré, flat image) — untested; the rig's delay is nearly constant while a
human's varies (the sword scorer checks that), and adding random delay eats the little time it has; every feint
needs the whole loop again.

**Why it doesn't scale:**
- **One rig per phone** — stand, second camera, monitor, computer, tuning. Nothing to copy-paste like a script.
- **Getting it to work even once is hard**: latency right at the human limit, the camera has to accept a hand on a
  screen, reactions have to vary like a person's.
- **Money needs history**: a phone clamped on a stand has no daily routine (GPS; with attestation, mocked GPS is
  caught), only meets its farm siblings over Bluetooth (farm rule), and a new device starts with low trust. A rig
  that passes one game still has to "live like a human" for days before it can approve a transfer.
- Exceptions: **the rune** has no real-time reaction (the AI sees it once and draws it with the 2/3 law), so it should
  build trust (tutorial, daily play) rather than be the only gate for a big amount. **The light check** would need the
  rendered face re-tinted with the phone's colours in real time (the rig sees them) — another layer of work; checking
  *where* the light falls on the face (forehead/nose vs cheeks), not just the average colour, would make it harder still.

**In one line for the pitch:** to beat us, an AI has to physically build a rig that draws a hand in real time,
faster than a person reacts, for every single phone — and then that phone has to live like a person for days.
We don't claim it's impossible; we make it not worth it.

### What's easier than a rig (and doesn't need an AI to play at all)

| attack | passes? | cost | fix |
|---|---|---|---|
| **relay**: the bot puts the bank's QR on a fake page ("scan for a free voucher"); a real person scans, plays, approves the bot's €4000 transfer | ✅ today | a phishing page | the phone shows **site + action + amount** before the fingerprint ("Lumen Bank — transfer €4000 · [I didn't ask for this]") — P1 (claim returns them) + P3 (screen) |
| **paid humans** (click farm) | ✅ | one person per verification | none — we raise the cost, we don't claim to stop people |
| **record a real person, play it back to the camera** | ❌ every game's seed differs (gusts, swords, rune, colours, signs) | — | — |
| **a screenshot → LLM → click agent** | ❌ 1–3 s per step is too slow for ring/sword, and it has no hand in front of a camera | — | — |
