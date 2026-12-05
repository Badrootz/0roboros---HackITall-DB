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
| ✅ `POST /api/devices` | `{"platform": "android", "model": "Pixel 7"}` → `{"device_id": "d_…", "device_token": "…"}` (token shown once; app keeps it in SecureStore behind biometrics) |
| ✅ `GET /api/devices/me/onboarding` (device) | → `{"games_done": 1, "games_needed": 3, "done": false, "next_kind": "sword"}` (`next_kind` null once done). Tutorial progress only — never the trust score |

### Onboarding (tutorial) — backend ✅ · web 🟡 · app 🟡
A new device plays **3 short games** (tilt-ball, sword, tilt-ball) right after registering, presented as
"learn how 0roboros works", not as a test. They are normal games **without a session**: `GET /api/challenge?kind={next_kind}`
then `POST /api/verify` with the device Bearer and no `session_id` → stored for the device.
- app (P3): after register, loop `GET /api/devices/me/onboarding` → open WebView `/play?onboarding=1&kind={next_kind}` until `done`.
- web (P2): `/play?onboarding=1` = same game, no `?session=` required, verify without `session_id`, then `postMessage({"type": "done"})`.
- an `unsure` in the tutorial doesn't count against the device; claims before the tutorial is done get `challenge`.

## Verification sessions (QR flow)
```
bank (/bank)        POST /api/sessions                 → shows QR with qr_url
app                 scans QR → POST /api/sessions/{id}/claim
  decision=allow     → biometric confirm → done
  decision=challenge → WebView {base}/play?session={id}&kind={challenge_kind} → game → POST /api/verify (with session) → done
bank                polls GET /api/sessions/{id} until status is final
```

| | |
|---|---|
| ✅ `POST /api/sessions` | `{"site": "lumen-bank", "action": "transfer", "amount": 500}` → `{"session_id": "s_…", "qr_url": "oroboros://verify/s_…", "expires_at": "…"}` |
| ✅ `GET /api/sessions/{id}` | → `{"status": "pending" \| "claimed" \| "allowed" \| "denied" \| "tarpit", "shown_as": "pending" \| "success" \| "denied"}` |
| ✅ `POST /api/sessions/{id}/claim` (device) | → `{"decision": "allow" \| "challenge" \| "step_up" \| "tarpit", "challenge_kind": "tilt-ball" \| "sword" \| null}` |

- **Web side is ready** and calls exactly these shapes: `/bank` (create + poll every 1.5 s), `/play` (challenge
  with `&session=`, verify with `session_id` + Bearer token). (`/bank?mock` still works for offline UI work.)
- `shown_as` is what the **site** may display. For `tarpit` it is `"success"` (fake). Only `/api/judge/*` reveals the truth.
- `step_up` = play a game **and** "confirm in your bank app" (for the demo: game + biometric).
- Sessions expire after 2 min (an unfinished expired session reads as `denied`). One device per session: second claim → `409`.
- Claim result: `allow` → status `allowed` at once, `tarpit` → `tarpit` at once; `challenge`/`step_up` → `claimed` until `/api/verify`.
- Device calls with a missing/unknown Bearer token → `401`.
- **Session games need the claiming device's token.** `GET /api/challenge?session=…` and `POST /api/verify` with a
  `session_id` (or with a challenge that was issued for a session) need `Authorization: Bearer` of the device that
  claimed it: missing/unknown token → `401`, another device → `403`. Verify **without** any session still works
  without a token (old web demo `/`).
- Claim restarts the 2 minutes (`expires_at` = claim time + 2 min), so the game can't expire mid-play.

## Games
| | |
|---|---|
| ✅ `GET /api/challenge?kind=tilt-ball` (or `kind=sword`) | → `{"id", "kind", "seed", "expires_at"}` · ✅ `&session={id}` (session must be `claimed`; kind defaults to its `challenge_kind`; **needs the claiming device's Bearer**) |
| ✅ `POST /api/verify` | `{"challenge_id", "telemetry": [{"t", "type", "data"}]}` → `{"challenge_id", "human_score", "verdict", "signals"}` · ✅ optional `"session_id"` + optional device Bearer: result stored for the device; session → `allowed` (human) / `denied` (unsure, or a bot verdict we're not sure of) / `tarpit` (**sure** bot, see below) |

Telemetry event types: see the `telemetry-format` skill.

### WebView ↔ app messages (P2 ↔ P3) — ✅ web side done (`frontend/src/pages/Play.tsx`)
`/play?session={id}&kind={challenge_kind}` runs that game (`tilt-ball` or `sword`; missing/unknown → `tilt-ball`), then calls
`window.ReactNativeWebView?.postMessage(JSON.stringify({"type": "done", "verdict": …, "session_id": …}))`.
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
| ✅ `POST /api/signals/location` (device) | `{"day": "2026-12-05", "samples": 40, "places": 3, "regularity": 0.8, "moving_minutes": 95, "night_home": true, "mocked_samples": 0}` |
| ✅ `POST /api/signals/ble` (device) | `{"contacts": [{"peer_id": "r_…", "seen_at": "…", "rssi": -60}]}` — `peer_id` = the other phone's rotating random ID |
| ✅ `POST /api/signals/rotating-id` (device) | `{"rotating_id": "r_…", "valid_from": "…"}` — so the backend can map peer ids to devices |

## Judge dashboard (web, demo only)
| | |
|---|---|
| ✅ `GET /api/judge/devices` | → `[{"device_id", "label", "trust": 0-100, "decision", "parts": {"games": {"value": 0.8, "reason": "…"}, …}, "sessions": [...]}]` — `trust` and `parts` come from the trust engine (`backend/app/trust/engine.py`) |

- `parts` keys (in this order): `games`, `routine`, `people`, `device`, `consistency`, `env`. `value` is 0–1.
  The web has labels for the first four; `consistency` and `env` are new (shown by key until P2 adds labels).
- `label` = the device `model` (seed: "Ana", "Mihai", "Ioana", "Emulator bot", "New phone").
- each item of `sessions` (newest first): `{"session_id", "site", "action", "status", "shown_as", "created_at"}`
- web page: `/judge` (add `?mock` for fake data while this endpoint doesn't exist; `/bank?mock` too)

## Trust engine (backend only — never shown to users or sites)
Score 0–100 = weighted parts × penalties:

| part | weight | from |
|---|---|---|
| `games` | 0.35 | last ~10 games, newer weigh more (`human_score`); `unsure` games in the 3-game tutorial are not counted |
| `routine` | 0.20 | `location_days` of the last 7 days: days with data, avg regularity, home at night |
| `people` | 0.15 | **reciprocal** BLE contacts in the last 7 days (the other phone saw our `rotating_id` within ±30 min), each worth the peer's own trust without its `people` part (2 trusted people = full); phones all created within one hour that only see each other → ×0.3, "suspicious". **Met nobody** → 0.3 (neutral), and for new accounts this part ramps in over 14 days (0% on day 0, 50% on day 7). **Only unconfirmed contacts** → 0 at full weight (never graced) |
| `device` | 0.10 | days since registration (full at 7) + `allowed` sessions (full at 5) |
| `consistency` | 0.10 | neutral 0.5 for now |
| `env` | 0.10 | 1 if no game had `env_flags` and no day had `mocked_samples`, else 0 |

Penalties, ×0.3 each: a **sure** bot verdict in the last 7 days · any mocked GPS · any game `env_flags`.

**Sure bot** = verdict `bot` **and** one of: `human_score ≤ 0.2` · `env_flags` in that game · mocked GPS on the
device · the previous game was also `bot`. A bot verdict without any of these is treated as a clumsy human:
session `denied`, next claim `step_up`.

### Decision at claim
1. last game is a **sure** bot → `tarpit` · last game is a bot verdict we're not sure of → `step_up`
2. fewer than 3 games (tutorial not finished) → `challenge`
3. otherwise by trust: `≥ 75 allow` · `40–75 challenge` · `< 40 step_up`

So **only a sure bot is ever tarpitted** — low trust alone (new or clumsy human) means "play again".
`challenge_kind` alternates `tilt-ball` / `sword` by number of games played.
