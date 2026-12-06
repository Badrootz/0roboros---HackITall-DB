# Battle plan

> Updated 12-05 (P2 pages done; see Status). Deadline **12-06 11:30**. Change it as you go, it's not sacred.
> Claude: read this before building anything new. **Work from the queue (Next up) below.** The API contract lives in [`API.md`](API.md).

## Status — update this when you finish something

| part | ✅ done | 🟡 next |
|---|---|---|
| **P1 backend** | health, tilt-ball + sword scorers, SPA fallback · step 2: every endpoint in `API.md` is real (✅) — SQLite, device tokens, sessions (2 min, restarted at claim, one device, 409), session games need the claiming device's token · **step 3: trust engine** (`trust/engine.py`: games, routine, reciprocal people, device, env + penalties → 0–100 → `trust/decide.py`), `/judge` shows real parts with reasons · **friendly rules:** 3-game tutorial (`GET /api/devices/me/onboarding`), 14-day grace for `people` (met nobody = neutral, fake contacts = 0), tarpit only for a *sure* bot (very low score, env flags, mocked GPS or 2 bot verdicts in a row) · **tarpit hardened:** public session = `shown_as` only, claim never says tarpit (decoy game), session verify = `{"ok": true}`, even response timing, `POST /api/siteverify` (site secret, real status), `/demo-bank/transfer` (money moves only on `allowed`), risk: amount ≥ 1000 → game, 20% spot-check, stale games halved · `mobile/src/api.ts` (types + helpers) · `scripts/seed_demo.py` (Edy/Mihai/Ioana ~85 allow, Emulator bot tarpit, New phone tutorial; `--device` gives Edy's week to the demo phone) · `scripts/e2e.sh` · **shared URL** `https://oroboros.taila0b243.ts.net` (Tailscale Funnel from P1's Mac, `make share`) · **gzip + cache headers** on the built web (first load ~23.5 MB → ~10.3 MB, repeat visits from cache; `/phone` refresh fixed) · **steps:** `POST /api/signals/location` takes optional `steps` (pedometer daily total), stored (startup migration adds the column, no wipe) and used in `routine` (0.8 × location + 0.2 × steps; days without steps unchanged) · **re-link after reinstall (Q18, backend):** `POST /api/devices` takes optional `hardware_id` → same `device_id` + history, new token, old token 401, `relinked: true`; one hardware_id = one device · **`make reset-demo DEVICE=d_xxx`** (Q19 + Q9): backup + wipe + seed, demo phone stays logged in as Edy; seed has 3 farm phones ("suspicious"); Q9 cases tested (`tests/test_reset_demo.py`) | `consistency` part (still neutral) · re-check thresholds when more real recordings land in `backend/tests/real_games/` (Q7 ✅: 4/4 jury human, all bots bot, no change) · tilt-ball: rope control (string, pulls only when taut; was a magnet), 7 gusts, reaction threshold 0.10 (gentle players like p01 were `unsure`) · **ring in the wind:** the ring also jumps on gusts 2, 4, 6 (forces a hand move; frames carry `tx, ty`), smoothness ramp 0.25–0.55 (catches the sneaky bot); old wind-only recordings (no `tx`) still scored as played · **rune in the rotation (Q20):** `challenge_kind` / `next_kind` can be `"rune"`, games rotate tilt-ball → sword → rune (tutorial = one of each) · **motion sensors:** every game's scorer flags a frozen accelerometer (emulator) as `env_flags` + `motion_static`; a real phone's noise is only the `motion_noise` signal, desktops (no motion) neutral · **red team part 1 (Q14):** `docs/RED-TEAM.md`; a session's game is now always the server's (`kind=baseline` was a free `allowed`), unknown kinds → 400 · **replay guard (fix 5):** tilt-ball `tx, ty` / sword `sx` must match the seed (else `bot`, `seed_mismatch` → tarpit in a session), the server re-simulates the tilt-ball ball (`ball_drift`), `on_target` < 0.25 from the server's ball vetoes · **light in the rotation (Q24):** `"light"` in `challenge_kind`, rotation from env `OROBOROS_KINDS` (default `tilt-ball,sword,rune,light`, `OROBOROS_KINDS=tilt-ball,sword` = safe demo games), tutorial stays tilt-ball → sword → rune · **Find the zone (Q24):** kind `"zone"`, path from the seed (`games/noise/world.ts` ↔ `scoring/zone.py`), frames per tick, server re-simulates the ball; signals `lag_ms`, `lag_cv`, `smoothness`, `in_zone`, `follow` (sims: humans 200/200, bots 0/600, replays on another seed 1/200) · **tuned on real phone rounds** (`data/splits.json`, `tests/test_real_recordings.py`): zone `follow` ≥ 0.57, speed ramp 20–45 ms → 14/14 phone rounds human (was 5/14), real replays on other seeds 1/380 human; rune power-law ramp 0.08–0.13 → 11/11 (was 10/11); report for the jury: `docs/CALIBRATION.md` + charts (`scripts/report_charts.py`) · **games by place:** tutorial = rune → zone → light (`tutorial_kind`), bank sessions = tilt-ball / sword (`session_kind`, default `OROBOROS_KINDS`) · **`make demo-degrade DEVICE=d_xxx`** (laptop only, no endpoint): mocked GPS today on that device → Edy 84 allow → 22 step_up, undo `make demo-restore DEVICE=…` (mocked GPS off on that device only → back to 84 allow) or `make reset-demo DEVICE=…` · **`GET /api/devices/me/people`** (for P3's "People met"): different devices met in person in 24 h / 7 days, counted like the trust engine (`met_in_person`) · `make stage-bot`: the bot-that-thinks-it-won scene for the demo · **needs P2:** `/play?onboarding=1`, `/play` uses `api.verifySession` and drops `verdict` from `postMessage`, `/bank` calls `api.bankTransfer` after `shown_as` is final · **needs P3:** tutorial screen after register, Play Integrity + hardware-key attestation at register (one account per real phone) |
| **P2 web** | `/` tilt-ball demo · `/bank` Lumen Bank (QR + polling) · `/play?session=` for the WebView (token, verify with session, `postMessage`, no verdict shown) · `/judge` dashboard · `?mock` fake backend · **sword game** (+ scorer `backend/app/scoring/sword.py`, tests) · `/play?…&kind=sword` · `/phone` web phone (whole flow without the app, real backend; demo backup) · "Save recording" + `rescore.py` · practice before games · **tarpit contract:** games use `api.verifySession` in a session (no verdict anywhere in the app flow), `/play?onboarding=1` (tutorial games, quiet), `/bank` settles via `/demo-bank/transfer` + dark "Bank server" demo panel (money sent vs blocked for review) | record real players, pitch deck + demo script, backup video · **`/judge?big` projector view** (newest verification big: trust number, parts, "site saw ✓ success" vs "0roboros really decided: blocked") · **light check** (liveness = gestures + light: screen colours from the seed the face must reflect + 3 seeded hand signs — `games/light/` + `scoring/light.py`, tests; `/` → Light check, `/play?kind=light`) · **rune game** (`games/rune/` + `backend/app/scoring/rune.py`, tests): `/` → Draw the rune, `/play?kind=rune`, `/phone` |
| **P3 app** | dev build on the phone · onboarding (permissions → `POST /api/devices`, token in SecureStore) · QR scan → biometric → claim → WebView `/play` (token injected, `done`/`error` messages) — whole flow works with the real backend · tutorial screen after register and on app start until done (`api.onboarding` → `onboardingUrl`, "Later" allowed; tested end to end on the shared URL) · GPS: background task, day summary on the phone → `POST /api/signals/location` · BLE: own Kotlin module `modules/oroboros-ble` — **foreground service, runs with the app closed** (notification "0roboros active", restarts after reboot), id = HMAC(daily random key, 15-min slot), service posts `rotating-id` + `ble` batches itself (kept offline, token Keystore-encrypted) · **steps** from the hardware step counter → `steps` in the location summary · **Q18** `hardware_id` at register (re-link after reinstall; dev builds show the device id on Home) · **look:** ouroboros icon + logo (blue), dark theme, Home as cards (routine + people as big numbers), backend URL defaults to the shared one without `.env` · **demo games list** (Home → "Demo: play our games": all 5 games in the WebView, no token so they never count; the game's Back returns to the list) · **demo log**: every round played there (challenge, raw telemetry, server verdict + signals) + a snapshot of the trust inputs (location summary, steps, Bluetooth, people met, `/judge` parts) → "Export JSON to laptop" over USB (`adb reverse tcp:8799 tcp:8799` + `python mobile/scripts/receive_log.py` → `mobile/demo-logs/`, git-ignored) · **dataset `data/`**: 50 real rounds from the demo phone as `oroboros-recording/1` files (`data/recordings/p3-phone/`, rescore with `backend/scripts/rescore.py`), `data/recordings/p1/` for P1's · logo credit "designed by Freepik - Magnific.com" on Home (free license needs it — also on the pitch credits slide) | Play Integrity / key attestation at register |

How to see the web part without a backend: `/bank?mock` (two "mock:" buttons under the QR fake a human
phone or a tarpitted bot) and `/judge?mock` in a second tab.

## Next up — the queue

**Where:** here (or on GitHub). Ask Claude **"what's next for me?"** (skill `next-task`) and it picks, marks and starts it.
**Rules:** `git pull --rebase` first → take the top open item for **your role** → mark it 🔨 and push right away
(so nobody does it twice) → when done mark ✅ in the same commit as the code, with "For P1/P2/P3:" lines if
others are affected. 🔗 = waits for another item.
**Your role's items are all done?** Take the top open item marked **any**, or ask the owner of a 🔨 item to
split it with you (say which part you take, in the item's line). Never start someone else's 🔨 item silently.

### Phase 1 — the whole demo works end-to-end on the real Android phone
| id | owner | item | done when |
|---|---|---|---|
| Q1 ❌ | — | ~~fill `docs/BRIEF.md`~~ dropped: the theme line is all we have | — |
| Q2 | P1 | stable HTTPS URL everyone uses (named tunnel or deploy), in the team chat + `mobile/.env` ✅ `https://oroboros.taila0b243.ts.net` (`make share`) | phone + laptops reach `/api/health` on it |
| Q3 ✅ | P2 | `/bank` uses `POST /demo-bank/transfer` (not `shown_as` alone): balance moves only on `allowed`; demo-only panel "server side: blocked for review" on tarpit | bot via `/phone` → page says sent, balance unchanged, panel says blocked |
| Q4 | P3 ✅ (tested on the phone via the shared URL: 3 games → home, games part 0.95 in `/judge`) | tutorial screen after register: 3 games via `onboardingUrl`, progress from `api.onboarding` | new phone → 3 games → home |
| Q5 | P3 ✅ (2 Androids: reciprocal contact on `/judge`; iPhone nRF Connect: one-sided, ignored; BLE kept — see `mobile/TESTING-BLE.md`) | BLE test with a 2nd device (borrowed Android, or nRF Connect on an iPhone advertising our UUID) | contact shows on `/judge` → decide: keep BLE or switch to QR vouch |
| Q6 ✅ | any (P2: 4 jury members, first time playing, all `human` 0.86–1.00 → `backend/tests/real_games/` + `test_real_games.py`; 10+ would be better) | record 10+ real people (tilt-ball + sword, "Save recording") | recordings shared with P1 |
| Q7 ✅ | P1 | 🔗Q6 tune scorer thresholds with `scripts/rescore.py` on the real recordings | real people → `human`, bots → `bot`, numbers in the commit |
| Q8 | all | integration check (`integration-check` skill): Android phone + `/bank` on the projector laptop | the demo script runs without touching code |

### Phase 2 — make it convincing
| id | owner | item | done when |
|---|---|---|---|
| Q9 ✅ | P1 | demo rehearsal data: `seed_demo.py --device <demo phone>` → demo phone trusted, fresh phone gets the tutorial, €1500 forces a game | all three cases shown on `/judge` |
| Q10 | P3 ✅ (service runs with the app closed; reciprocal contact between 2 phones confirmed by the backend) | if BLE kept: native foreground service (app closed, notification "0roboros active"), IDs derived on the phone from a daily key, contacts stored + sent in batches · else: QR vouch between phones | contact recorded with the app closed |
| Q11 | P2 | pitch deck v1 + demo script + jury Q&A (`red-team-captcha`, `docs/PRIOR-ART.md`) (🔨 P2) | deck in the repo / shared link |
| Q12 ❌ | — | ~~`consistency` trust part~~ dropped (games changed tonight, old baselines no longer match); roadmap slide only, part stays neutral 0.5 | — |
| Q13 ✅ | P2 (`/judge?big` or "projector view" button) | `/judge` for the projector: big trust number, "site saw success / really blocked" contrast | readable from the back of the room |
| Q14 | any (✅ P1 part 1: rules → `docs/RED-TEAM.md`, scripts `bots/rt*.py`; fix 1 done (session game locked), fix 5 done (replay: frames must match the seed, server-side ball → naive replay 0/30, tarpitted); open: oracle, judge key, relay · scorer attacks 3–4 wait for Q23) | red-team pass (`red-team-captcha` skill) → fix or list honest limits for the pitch | report table in `docs/` |
| Q18 | P1 ✅ · P3 ✅ (tested on SM-A566B: register twice → same `device_id`, no new device on `/judge`) | **re-link after reinstall:** `POST /api/devices` takes optional `hardware_id` (sha256 of ANDROID_ID + app salt, hashed again on the server); known hash → same `device_id`, new token, old token 401, `"relinked": true`; one hardware_id = one device (anti-farm). P3 then sends it (`expo-application`) | reinstall the app → `/judge` shows the same device with its history (today a reinstall makes a new device and orphans the history) |
| Q19 ✅ | P1 | `make reset-demo`: wipe `backend/data/oroboros.db`, run `seed_demo.py` (optionally `--device <demo phone>`) — part of Q9 | one command gives a clean `/judge` before the demo |
| Q20 ✅ | P1 | 🔗rune game (pushed by P2) **into the rotation** — contract change with the `api-contract` skill: `"rune"` in `challenge_kind` / `next_kind` (`models.py`, `frontend/src/lib/api.ts`, `mobile/src/api.ts`, `docs/API.md`), then `trust/decide.py` hands it out (e.g. tilt-ball → sword → rune, and as one of the 3 tutorial games) | a session claimed on the phone can get `challenge_kind: "rune"` and `/judge` shows the game |
| Q22 | P3 | 🔗Q20 `ChallengeKind` gets `'rune'` (comes with Q20's contract commit) + a line for `rune` in `mobile/src/screens/Tutorial.tsx` ("Raise your index finger and trace the glowing rune in the air.") · test on the demo phone: finger **pointing up** (pointed at the camera the tip can't be tracked — the game then freezes and says so), camera fps in the WebView | rune playable from a real QR session on the Android phone |
| Q23 ❌ | — | ~~record 5+ people on the rune~~ dropped: no more recordings; scorers get tuned on a dataset from our own repeated test games | — |
| Q24 ✅ | P1 → P3 (✅ P1: light + Find the zone in the rotation, `OROBOROS_KINDS`; zone game wired to the server seed + telemetry, scorer `scoring/zone.py` · P3: intro texts) | 🔗light check + "Find the zone" (pushed by P2) **into the rotation:** scorer for Find the zone (`scoring/noise.py`), `"light"` + the zone kind in `challenge_kind` / `next_kind` (`api-contract`), `trust/decide.py` rotation from env `OROBOROS_KINDS` (default all games with a scorer; `OROBOROS_KINDS=tilt-ball,sword` = safe demo games); tutorial stays tilt-ball/sword/rune. Then P3: intro texts in the app (like Q22) | a session claimed on the phone can get `light` / the zone game, `/judge` shows it; `OROBOROS_KINDS` switches back to the safe games |
| Q25 | P3 | 🔗Q24 `'light'` in `ChallengeKind` + a line in `Tutorial.tsx` if it's used there · test on the demo phone: screen brightness max, face in frame — needs internet (face model loads from Google) | light check passes on the phone (`reflection_z` ≥ 4.5 on `/judge`) |
| Q26 | P1 | 🔗P3's demo log (`mobile/src/demoLog.ts`) wants **every number the trust score uses**, but `/api/judge/devices` only gives each part's `value` + `reason`. Add a judge-only breakdown (e.g. `GET /api/judge/devices/{id}/inputs`, with `api-contract`): the games counted (kind, verdict, human_score, signals, age, weight after the stale halving), routine days used (summaries + steps), people counted (peer device, peer trust, when), device/env flags, penalties, part weights → trust. Judge-only, never to the app's user. Also: pull + restart `make share` (the shared URL still answers `kind=zone` with 400, and the phone's demo list needs the new `/` for Back → app list) | P3 adds it to the export; the JSON shows how the trust number was built, part by part |

### Phase 3 — finish
| id | owner | item |
|---|---|---|
| Q15 | all | feature freeze — bugs only · set `EXPO_PUBLIC_LOCATION_INTERVAL_MIN` / `EXPO_PUBLIC_BLE_ROTATE_MIN` back to 15 on the demo phone |
| Q16 | any | backup demo video (full flow + bot tarpitted) |
| Q17 | all | 2 full rehearsals, submit by **11:30** |

**Parked — grab if idle (roadmap slide otherwise):** light-captcha prototype (screen-colour reflection liveness),
Play Integrity / key attestation, iOS app, leaderboard.

## The pitch in one line

**A CAPTCHA you don't solve once — a hidden trust factor you build by living like a human.**
The product is the **app** (anti-bot / anti-AI human signal). Verification is generic — any site can ask;
Lumen Bank is just *one example integration* for the demo (the jury is a bank).
The **0roboros** Android app collects human signals over time (how you play, your daily routine, the
people you meet). Sites ask "is this a human?" via a QR code and get a decision, not a puzzle.
Bots get a fake "success" (tarpit), never a clear "no".

## Team & devices

| role | owns | laptop | phone |
|---|---|---|---|
| **P1 — Backend & trust** | `backend/` | Mac | iPhone |
| **P2 — Web, demo & pitch** | `frontend/` + pitch | Windows/Linux | iPhone |
| **P3 — Android app** | `mobile/` | Windows/Linux | **Android = the demo phone** |

Decided: **Android only** for the app (Android Studio runs on every laptop, BLE advertising works,
`mocked` GPS flag exists). iPhones test the web pages in Safari through the tunnel, and one of them
can act as the second BLE device (nRF Connect app advertising our service UUID) if we can't borrow
a second Android.

## What we build

| # | Feature | Owner | Must / Nice |
|---|---|---|---|
| 1 | Android app (Expo) with games in a full-screen WebView | P3 | must |
| 2 | Device registration + biometric gate (fingerprint / face unlock) | P3 + P1 | must |
| 3 | QR verification flow: site shows QR → app scans → plays → site gets decision | P1 + P2 + P3 | must |
| 4 | Trust engine (hidden score per device) + decision + tarpit | P1 | must |
| 5 | Tutorial = tilt-ball with hand (works) → first trust data ("enrollment") | P2 | must |
| 6 | Second game: catch the falling sword, with feints | P2 | must |
| 7 | GPS every 15 min, summarised **on the phone**, only scores sent | P3 + P1 | must |
| 8 | Fictional bank demo page **"Lumen Bank"** (transfer protected by our QR) — no real bank branding | P2 | must |
| 9 | Judge dashboard: trust breakdown, sessions, tarpitted bots | P2 + P1 | must |
| 10 | Demo seed: a "human" device with ~7 days of history + a bot device | P1 | must |
| 11 | Bluetooth proximity: rotating IDs → "met N real people" | P3 | **go/no-go at 20:00** → else QR vouch |
| 12 | Leaderboard | P2 | nice |
| 13 | IP country vs device timezone (catches VPNs) | P1 | nice |

**Roadmap slide only:** iOS app, device attestation (Play Integrity), LAN/online multiplayer, continuous GPS.

## Architecture

```
Lumen Bank (/bank, laptop) ──POST /api/sessions──▶ FastAPI ◀──signals (GPS, BLE)── 0roboros app (Android)
     ▲  shows QR, polls status                        │  trust engine                 │ scans QR, biometrics
     └────────── shown_as: success/denied ◀───────────┤                               ▼
                                                      └── challenge/verify ◀── WebView: /play?session=…
Judge dashboard (/judge) ◀── trust breakdown ─────────┘
```

One FastAPI app serves API + web pages behind **one public HTTPS URL** (camera in WebView needs HTTPS).

## Tasks

**P1 — Backend & trust (`backend/`)**
1. Stable HTTPS URL for everyone (tunnel on the Mac, or deploy) + SPA fallback so `/bank`, `/judge`, `/play` survive refresh — **first, others depend on it**
2. SQLite + SQLModel: `devices`, `game_results`, `sessions`, `location_days`, `ble_contacts`, `rotating_ids`
3. Endpoints from `API.md`; link `/api/verify` to device + session
4. `app/trust/engine.py` (score 0–100 + one reason per part) and `app/trust/decide.py` (bands + tarpit)
5. `scripts/seed_demo.py`: "human" device with 7 days of history, "bot" device
6. Later: tune game thresholds on real recordings from P2

**P2 — Web, demo & pitch (`frontend/` + everything the jury sees)**
1. ✅ Simple routing: `/` (current), `/play`, `/bank`, `/judge` (`src/App.tsx` + `src/pages/`)
2. ✅ `/play?session=&kind=` for the WebView: reads `window.OROBOROS.token`, runs tilt-ball or sword, verifies with the session, `postMessage` done/error
3. ✅ Sword with feints (`games/sword/` + `backend/app/scoring/sword.py` + `tests/test_sword.py`, sim: `python -m tests.sim_sword`)
4. ✅ `/bank`: Lumen Bank, transfer form → create session → QR (`qrcode` npm) → poll → show `shown_as`
5. ✅ `/judge`: devices, trust parts with reasons, sessions incl. tarpitted (polls every 2 s)
6. 🔶 Record 10–15 real people at the event — **tool ready**: "Save recording ⬇" on `/` + `backend/scripts/rescore.py` (README → Recording real players). Recording itself still to do
7. 🟡 **Pitch:** deck, demo script, answers to jury questions (`red-team-captcha` skill), **backup demo video** — start drafting early, not at 9 AM

**P3 — Android app (`mobile/`)** — see `mobile/README.md`
1. **First:** Android Studio + USB debugging → `npx expo run:android` works on the Android phone (slow first build)
2. First launch: permissions (camera, location "always", Bluetooth, biometrics) → `POST /api/devices` → token in SecureStore
3. Scan QR (`expo-camera`) → `claim` → biometric confirm → if challenge: WebView `/play?session=` with injected token
4. Background location every 15 min (`expo-location` + `expo-task-manager`), summarise on the phone, send daily summary; count `mocked` samples
5. BLE (`react-native-ble-plx` scan + an advertiser lib): rotating ID every 15 min → `/api/signals/rotating-id`, contacts → `/api/signals/ble`. **Not working by 20:00 → cut**, do QR vouch instead

## How we integrate

- **Contract first:** `docs/API.md` is agreed by 16:15. Until real endpoints exist, P2/P3 work against
  stubs (P1 ships stub endpoints returning fixed JSON in the first hour).
- **Own your folder.** Touching someone else's folder → tell them first. Shared files: `docs/API.md`,
  `backend/app/models.py`, `frontend/src/lib/api.ts`, `mobile/src/api.ts` — change via the `api-contract` skill.
- **Git:** everyone on `main`, small commits, `git pull --rebase` before every push, push at least hourly.
  Never commit `.env`, `node_modules`, `.venv`, `android/`.
- **Integration checkpoints** (`integration-check` skill): 18:30 (each part alone), **21:00 end-to-end**, 01:00, 08:30.

## Timeline

| when | milestone |
|---|---|
| 15:50 | repo on GitHub, everyone cloned; P3 starts Android Studio install |
| 16:15 | `API.md` agreed; P1 posts the HTTPS URL + stub endpoints |
| 18:30 | each part works alone (backend via curl, `/bank` + `/play` in browser, app on phone reaches `/api/health`) |
| 20:00 | **BLE go/no-go** |
| 21:00 | **end-to-end**: bank → QR → phone → game → decision on the bank page |
| 01:00 | tarpit, judge dashboard, seed data, sword game |
| night | sleep in shifts (3–4 h each) |
| 08:30 | **feature freeze** — bugs only |
| 08:30–11:00 | pitch deck, 2 demo rehearsals, **record a backup demo video** |
| 11:30 | submit |

## Demo script (3 min)

1. Lumen Bank on the projector → "Transfer €500" → QR.
2. Android phone scans → biometric → hand game → passes → transfer done on the projector.
3. Sneaky bot tries → bank says "success" → judge dashboard: **tarpitted**.
4. Judge dashboard: why the human is trusted (games, routine, people met) — no raw GPS stored.
5. Honest limits + roadmap (attestation, iOS, opt-in).

## Risks

- **One Android phone** → second BLE device: borrow one, or nRF Connect on an iPhone.
- **Android Studio download** on event Wi-Fi (several GB) → Plan B: EAS cloud build (`mobile/README.md`).
- **HTTPS URL changes** with quick tunnels → app reads `EXPO_PUBLIC_API_URL`; restart Metro after changing.
- **Privacy** (bank jury): coordinates never leave the phone; scores only; user can delete their data.
- **Live demo fails** → backup video.
