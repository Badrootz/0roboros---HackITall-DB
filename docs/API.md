# API contract

The one place where backend (P1), web (P2) and app (P3) meet. **Change it here first**, in the same
commit as the code, and tell the others. Code mirrors: `backend/app/models.py`,
`frontend/src/lib/api.ts`, `mobile/src/api.ts`. Use the `api-contract` Claude skill.

All JSON. Base URL = one public HTTPS URL (FastAPI serves API + web pages).
Device calls send `Authorization: Bearer <device_token>`.

Status: ✅ real · 🔶 stub (shape is final, returns fixed data — code against it now) · 🟡 to build

> **Stub behaviour (12-05 16:45):** `POST /api/devices` always returns `d_demo`; sessions are always `s_demo`;
> `GET /api/sessions/{id}` is always `allowed`/`success`; `claim` always says `challenge` + `tilt-ball`;
> signals are validated but not stored; `/api/judge/devices` returns two fixed demo devices.
> Web pages `/bank`, `/judge`, `/play` survive refresh (SPA fallback in `main.py`, demo mode).

## Health
| | |
|---|---|
| ✅ `GET /api/health` | → `{"status": "ok"}` |

## Devices (app ↔ backend)
| | |
|---|---|
| 🔶 `POST /api/devices` | `{"platform": "android", "model": "Pixel 7"}` → `{"device_id": "d_…", "device_token": "…"}` (token shown once; app keeps it in SecureStore behind biometrics) |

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
| 🔶 `POST /api/sessions` | `{"site": "lumen-bank", "action": "transfer", "amount": 500}` → `{"session_id": "s_…", "qr_url": "oroboros://verify/s_…", "expires_at": "…"}` |
| 🔶 `GET /api/sessions/{id}` | → `{"status": "pending" \| "claimed" \| "allowed" \| "denied" \| "tarpit", "shown_as": "pending" \| "success" \| "denied"}` |
| 🔶 `POST /api/sessions/{id}/claim` (device) | → `{"decision": "allow" \| "challenge" \| "step_up" \| "tarpit", "challenge_kind": "tilt-ball" \| "sword" \| null}` |

- **Web side is ready** and calls exactly these shapes: `/bank` (create + poll every 1.5 s), `/play` (challenge
  with `&session=`, verify with `session_id` + Bearer token). Until the backend has them, use `/bank?mock`.
- `shown_as` is what the **site** may display. For `tarpit` it is `"success"` (fake). Only `/api/judge/*` reveals the truth.
- `step_up` = play a game **and** "confirm in your bank app" (for the demo: game + biometric).
- Sessions expire after 2 min. A session can be claimed by one device only.

## Games
| | |
|---|---|
| ✅ `GET /api/challenge?kind=tilt-ball` (or `kind=sword`, ✅ scorer exists) | → `{"id", "kind", "seed", "expires_at"}` · 🟡 add `&session={id}` |
| ✅ `POST /api/verify` | `{"challenge_id", "telemetry": [{"t", "type", "data"}]}` → `{"challenge_id", "human_score", "verdict", "signals"}` · 🟡 add `"session_id"`, store result for the device, update session |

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

All three answer `{"ok": true}`.
| | |
|---|---|
| 🔶 `POST /api/signals/location` (device) | `{"day": "2026-12-05", "samples": 40, "places": 3, "regularity": 0.8, "moving_minutes": 95, "night_home": true, "mocked_samples": 0}` |
| 🔶 `POST /api/signals/ble` (device) | `{"contacts": [{"peer_id": "r_…", "seen_at": "…", "rssi": -60}]}` — `peer_id` = the other phone's rotating random ID |
| 🔶 `POST /api/signals/rotating-id` (device) | `{"rotating_id": "r_…", "valid_from": "…"}` — so the backend can map peer ids to devices |

## Judge dashboard (web, demo only)
| | |
|---|---|
| 🔶 `GET /api/judge/devices` | → `[{"device_id", "label", "trust": 0-100, "decision", "parts": {"games": {"value": 0.8, "reason": "…"}, …}, "sessions": [...]}]` |

- `parts` keys the web knows labels for: `games`, `routine`, `people`, `device` (others are shown by key). `value` is 0–1.
- each item of `sessions` (newest first): `{"session_id", "site", "action", "status", "shown_as", "created_at"}`
- web page: `/judge` (add `?mock` for fake data while this endpoint doesn't exist; `/bank?mock` too)

## Trust decision bands
`≥ 75 allow` · `40–75 challenge` · `20–40 step_up` · `< 20` or last verdict `bot` → `tarpit`
