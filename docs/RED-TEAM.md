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
