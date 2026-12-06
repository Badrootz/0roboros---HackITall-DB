# API contract

The one place where backend (P1), web (P2) and app (P3) meet. **Change it here first**, in the same
commit as the code, and tell the others. Code mirrors: `backend/app/models.py`,
`frontend/src/lib/api.ts`, `mobile/src/api.ts`. Use the `api-contract` Claude skill.

All JSON. Base URL = one public HTTPS URL (FastAPI serves API + web pages).
Device calls send `Authorization: Bearer <device_token>`.

Status: ✅ real · 🔶 stub (shape is final, returns fixed data — code against it now) · 🟡 to build

> **Backend is real (12-05, step 3 + friendly rules):** SQLite (`backend/data/oroboros.db`), device tokens (hash only),
> sessions with 2-min expiry, game results + signals stored per device, **trust engine** decides at claim
> (see "Trust engine" below). Demo data: `cd backend && .venv/bin/python -m scripts.seed_demo [--device d_xxx]`.
> Web pages `/bank`, `/judge`, `/play` survive refresh (SPA fallback in `main.py`, demo mode).

## Health
| | |
|---|---|
| ✅ `GET /api/health` | → `{"status": "ok"}` |

## Devices (app ↔ backend)
| | |
|---|---|
| ✅ `POST /api/devices` | `{"platform": "android", "model": "Pixel 7", "hardware_id": "…"}` → `{"device_id": "d_…", "device_token": "…", "relinked": false}` (token shown once; app keeps it in SecureStore behind biometrics) |

**Re-link after reinstall** (`hardware_id` optional; backend ✅ · app ✅): the app sends `hardware_id` = hex
sha256(ANDROID_ID + app salt), 16–128 chars. The backend keeps only a keyed hash of it (`OROBOROS_HARDWARE_SECRET`).
Known `hardware_id` → **same `device_id`** (history kept), new token, the old token answers `401`, `"relinked": true`.
One `hardware_id` = one device (anti-farm: reinstalling can't mint fresh devices). Without `hardware_id` → a new device
each time, as before. Honest limit: a script can invent hardware_ids — real proof of a phone is Play Integrity (parked).
| ✅ `GET /api/devices/me/onboarding` (device) | → `{"games_done": 1, "games_needed": 3, "done": false, "next_kind": "zone"}` (`next_kind`: `rune` → `zone` → `light`, null once done). Tutorial progress only — never the trust score |
| ✅ `GET /api/devices/me/people` (device) | → `{"met_24h": 2, "met_7d": 5}` — how many **different people (devices)** this phone met in person in the last 24 h / 7 days, counted the way the trust engine counts them: rotating ids resolved to devices, **both phones saw each other** (±30 min), each device once however often you met. Counts only — never the trust score or who they are. The app shows these as "People met" (its own BLE count is per rotating id, so the same person counts again every 15 min) |

### Onboarding (tutorial) — backend ✅ · web 🟡 · app ✅
A new device plays **3 short games**, always in this order: **rune → zone → light** (game 1, 2, 3), right after registering, presented as
"learn how 0roboros works", not as a test. They are normal games **without a session**: `GET /api/challenge?kind={next_kind}`
then `POST /api/verify` with the device Bearer and no `session_id` → stored for the device.
- app (P3): after register, loop `GET /api/devices/me/onboarding` → open WebView `/play?onboarding=1&kind={next_kind}` until `done`.
- ✅ web (P2): `/play?onboarding=1` = same game, no `?session=` required, verify without `session_id`, then `postMessage({"type": "done"})`.
- "done" = 3 games played, whatever their kind; an `unsure` in the tutorial doesn't count against the device; claims
  before the tutorial is done get `challenge` with a **session** game (tilt-ball / sword), not the tutorial's.

## Verification sessions (QR flow)
```
bank (/bank)        POST /api/sessions                 → shows QR with qr_url
app                 scans QR → POST /api/sessions/{id}/claim
  decision=allow     → biometric confirm → done
  decision=challenge → WebView {base}/play?session={id}&kind={challenge_kind} → game → POST /api/verify (with session) → {"ok": true}
bank page           polls GET /api/sessions/{id} until shown_as is final ("success" | "denied")
bank server         POST /api/siteverify (site secret) → the REAL status → move money only if "allowed"
```

**Tarpit rule: nothing a bot can reach reveals a tarpit.** The public session status is only `shown_as`, claim
never answers `tarpit` (a sure bot gets a normal-looking decoy game), verify in a session answers only
`{"ok": true}`, and claim / session verify / siteverify take the same time for every outcome (~250 ms floor + jitter,
`OROBOROS_MIN_RESPONSE_MS`). The truth goes server-to-server to the site (`/api/siteverify`) and to `/judge` (demo).

| | |
|---|---|
| ✅ `POST /api/sessions` | `{"site": "lumen-bank", "action": "transfer", "amount": 500}` → `{"session_id": "s_…", "qr_url": "oroboros://verify/s_…", "expires_at": "…"}` |
| ✅ `GET /api/sessions/{id}` (public) | → `{"shown_as": "pending" \| "success" \| "denied"}` — **no `status`** (a tarpit is `"success"` here) |
| ✅ `POST /api/sessions/{id}/claim` (device) | → `{"decision": "allow" \| "challenge" \| "step_up", "challenge_kind": "tilt-ball" \| "sword" \| "rune" \| "light" \| "zone" \| null}` — **never `"tarpit"`**; by default only `tilt-ball` / `sword` (the type keeps every kind: `OROBOROS_KINDS` can widen it) |
| ✅ `POST /api/siteverify` (site server) | header `Authorization: Bearer <site_secret>`, body `{"session_id"}` → `{"status": "allowed" \| "denied" \| "tarpit" \| "pending", "decided_at": "…" \| null, "action", "amount"}`. No/unknown key → `401`; key of another site → `403`. Never the trust score |

- **Web side is ready** and calls exactly these shapes: `/bank` (create + poll every 1.5 s), `/play` (challenge
  with `&session=`, verify with `session_id` + Bearer token). (`/bank?mock` still works for offline UI work.)
- `shown_as` is what the **site's page** may display. For `tarpit` it is `"success"` (fake). The real status: `/api/siteverify` (site's server) and `/api/judge/*` (demo).
- Site secrets: env `OROBOROS_SITE_KEYS="lumen-bank:<secret>,shop:<secret>"`. Unset → dev-only default `lumen-bank:dev-only-lumen-secret` (never in production).
- `step_up` = play a game **and** "confirm in your bank app" (for the demo: game + biometric).
- Sessions expire after 2 min (an unfinished expired session reads as `denied`). One device per session: second claim → `409`.
- Claim result: `allow` → status `allowed` at once; `challenge`/`step_up` → `claimed` until `/api/verify`. A sure bot gets
  `challenge` (decoy): the session ends as `tarpit` whatever the game says.
- Device calls with a missing/unknown Bearer token → `401`.
- **Session games need the claiming device's token.** `GET /api/challenge?session=…` and `POST /api/verify` with a
  `session_id` (or with a challenge that was issued for a session) need `Authorization: Bearer` of the device that
  claimed it: missing/unknown token → `401`, another device → `403`. Verify **without** any session still works
  without a token (old web demo `/`).
- Claim restarts the 2 minutes (`expires_at` = claim time + 2 min), so the game can't expire mid-play.

## Games
| | |
|---|---|
| ✅ `GET /api/challenge?kind=tilt-ball` (or `kind=sword`, `kind=rune`, `kind=light`, `kind=zone`) | → `{"id", "kind", "seed", "expires_at"}`; only real game kinds (`baseline` / unknown → `400`, missing → `tilt-ball`) · ✅ `&session={id}` (session must be `claimed`; the game is always the session's `challenge_kind` — another `kind` → `400`; **needs the claiming device's Bearer**) |
| ✅ `POST /api/verify` | `{"challenge_id", "telemetry": [{"t", "type", "data"}]}` → `{"challenge_id", "human_score", "verdict", "signals"}` **only without a session** (web demo `/`). With a session (`"session_id"` or a challenge issued for one) → **`{"ok": true}` only** (a `session_id` needs a challenge fetched with `&session=` for that same session, else `400`); result stored for the device; session → `allowed` (human) / `denied` (unsure, or a bot verdict we're not sure of) / `tarpit` (**sure** bot or decoy). **Replay guard:** tilt-ball frames must carry this challenge's ring `tx, ty`, sword frames its `sx` (the server recomputes both from the seed; the web games already send them) — a recording from another challenge or with them missing → `bot` 0 (signal `seed_mismatch`). The tilt-ball ball is re-simulated from `ux, uy` on the server (client `bx, by` only compared: signal `ball_drift`) |

Telemetry event types: see the `telemetry-format` skill.

### WebView ↔ app messages (P2 ↔ P3) — ✅ web side done (`frontend/src/pages/Play.tsx`)
`/play?session={id}&kind={challenge_kind}` runs that game (`tilt-ball`, `sword`, `rune`, `light` or `zone`; missing/unknown → `tilt-ball`), then calls
`window.ReactNativeWebView?.postMessage(JSON.stringify({"type": "done", "session_id": …}))` — **no `verdict`** (verify in a session
no longer returns one; ✅ web uses `api.verifySession`). In onboarding (`?onboarding=1`): `{"type": "done"}` only.
The app closes the WebView on `done`. On error: `{"type": "error", "message": …}`.
The app injects `window.OROBOROS = {"token": "<device_token>"}` with `injectedJavaScriptBeforeContentLoaded`
(never put the token in the URL); the page sends it as `Authorization: Bearer …` to `/api/verify`.
`/play` shows an intro with a **Start** button (camera starts on tap), then the game, then a neutral "Thanks, all
done" — it never shows the verdict (a bot must not learn if it passed). Missing `?session=` → `{"type":"error"}` at once.
WebView needs camera permission granted (`mediaCapturePermissionGrantType="grant"`, see `mobile/README.md`).

## Signals (app → backend) — summaries only, never raw coordinates

All three answer `{"ok": true}` and are stored for the device. Location: one row per device per `day` (re-sending a day replaces it).
| | |
|---|---|
| ✅ `POST /api/signals/location` (device) | `{"day": "2026-12-05", "samples": 40, "places": 3, "regularity": 0.8, "moving_minutes": 95, "night_home": true, "mocked_samples": 0, "steps": 6200}` — `steps` optional: daily total from the phone's pedometer, ≥ 0; `null`/missing = not measured (older app builds) |
| ✅ `POST /api/signals/ble` (device) | `{"contacts": [{"peer_id": "r_…", "seen_at": "…", "rssi": -60}]}` — `peer_id` = the other phone's rotating random ID |
| ✅ `POST /api/signals/rotating-id` (device) | `{"rotating_id": "r_…", "valid_from": "…"}` — so the backend can map peer ids to devices |

## Judge dashboard (web, demo only)
| | |
|---|---|
| ✅ `GET /api/judge/devices` | → `[{"device_id", "label", "trust": 0-100, "decision", "parts": {"games": {"value": 0.8, "reason": "…"}, …}, "sessions": [...]}]` — `trust` and `parts` come from the trust engine (`backend/app/trust/engine.py`) |

- `parts` keys (in this order): `games`, `routine`, `people`, `device`, `consistency`, `env`. `value` is 0–1.
  The web has labels for the first four; `consistency` and `env` are new (shown by key until P2 adds labels).
- `label` = the device `model` (seed: "Edy", "Mihai", "Ioana", "Emulator bot", "New phone").
- each item of `sessions` (newest first): `{"session_id", "site", "action", "status", "shown_as", "created_at"}`
- web page: `/judge` (add `?mock` for fake data while this endpoint doesn't exist; `/bank?mock` too)

## Trust engine (backend only — never shown to users or sites)
Score 0–100 = weighted parts × penalties:

| part | weight | from |
|---|---|---|
| `games` | 0.35 | last ~10 games, newer weigh more (`human_score`); `unsure` games in the 3-game tutorial are not counted |
| `routine` | 0.20 | `location_days` of the last 7 days: days with data, avg regularity, home at night. If any day has `steps`: routine = 0.8 × that + 0.2 × avg of min(steps / 5000, 1) over the days with steps (days without steps change nothing, no penalty) |
| `people` | 0.15 | **reciprocal** BLE contacts in the last 7 days (the other phone saw our `rotating_id` within ±30 min), each worth the peer's own trust without its `people` part (2 trusted people = full); **3 or more** phones all created within one hour that only see each other → ×0.3, "suspicious" (a pair of friends who installed together is not a farm). **Met nobody** → 0.3 (neutral), and for new accounts this part ramps in over 14 days (0% on day 0, 50% on day 7). **Only unconfirmed contacts** → 0 at full weight (never graced) |
| `device` | 0.10 | days since registration (full at 7) + `allowed` sessions (full at 5) |
| `consistency` | 0.10 | neutral 0.5 for now |
| `env` | 0.10 | 1 if no game had `env_flags` and no day had `mocked_samples`, else 0. A game gets `env_flags` from the `env` event (webdriver / software GPU / virtual camera) **or** from frozen phone motion (≥ 60 `motion` events with std(\|a\|) < 0.005 m/s² or \|a\| always 9.80665 = emulator → signal `motion_static`). Noisy motion = signal `motion_noise` only; no motion (desktop) = neutral |

Penalties, ×0.3 each: a **sure** bot verdict in the last 7 days · any mocked GPS · any game `env_flags`.

**Sure bot** = verdict `bot` **and** one of: `human_score ≤ 0.2` · `env_flags` in that game · mocked GPS on the
device · the previous game was also `bot`. A bot verdict without any of these is treated as a clumsy human:
session `denied`, next claim `step_up`.

### Decision at claim
1. a **sure** bot in the last 7 days → `tarpit` (internal; on the wire it's a decoy `challenge`) · last game is a bot
   verdict we're not sure of → `step_up`
2. fewer than 3 games (tutorial not finished) → `challenge`
3. otherwise by trust: `≥ 75 allow` · `40–75 challenge` · `< 40 step_up`
4. risk on an `allow`: session `amount ≥ 1000` → `challenge`; and a **20 % spot-check** → `challenge`
   (deterministic per session id, keyed by `OROBOROS_SPOT_SECRET`)

So **only a sure bot is ever tarpitted** — low trust alone (new or clumsy human) means "play again".
The `games` part is halved when the last game is older than 7 days (trust fades if you stop showing up).
Session games (`challenge_kind` of a claim: challenge, step_up and the tarpit decoy) alternate by number of games played
through **`OROBOROS_KINDS`** (server env, comma list; **default `tilt-ball,sword`**; only kinds with a scorer, unknown names
ignored, empty → `tilt-ball,sword`; e.g. `OROBOROS_KINDS=tilt-ball,sword,rune,light,zone` hands out every game).
The tutorial (first 3 games, `next_kind` of onboarding) is always `rune` → `zone` → `light`, whatever `OROBOROS_KINDS` says.

## Demo bank server (Lumen Bank, fictional) — what a real site's backend does
| | |
|---|---|
| ✅ `POST /demo-bank/transfer` | `{"session_id", "amount"}` → `{"shown": "success" \| "denied", "real": "done" \| "blocked_for_review" \| "denied", "balance"}`. Calls siteverify internally with the lumen-bank key; money moves **only** on `allowed`. `pending` → `409`, amount ≠ verified amount → `400`, same session twice → `409` |
| ✅ `GET /demo-bank/balance` | → `{"balance": 12500.0}` (in memory, restart = reset) |

- `real` exists only for the demo panel — a real bank would never send it to the browser.
- ✅ web (`/bank`): after `shown_as` is final, call `api.bankTransfer(session_id, amount)` and show `shown`; the demo
  panel may show `real` + balance. Dev server: proxy `/demo-bank` to `:8000` like `/api`.

