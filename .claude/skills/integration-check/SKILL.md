---
name: integration-check
description: Run an integration checkpoint of the whole 0roboros flow (backend + web pages + Android app) and report what works and what's blocking. Use at the planned checkpoints (18:30, 21:00, 01:00, 08:30), before the demo, or when the user asks "does everything still work together?".
---

# Integration check

Goal: in 10 minutes, know which links of the chain work. Report, don't fix (unless it's a one-liner in the
user's own folder). The chain:

```
Lumen Bank /bank → POST /api/sessions → QR → app scans → claim → biometric → WebView /play?session=
→ game → POST /api/verify (+session) → trust engine → session status → /bank shows result → /judge shows truth
```

## Steps (stop at the first broken link, but list everything you checked)
1. **Repo:** `git pull --rebase` clean? `docs/API.md` statuses match reality?
2. **Backend:** `make test` passes. Backend running; public HTTPS URL answers `GET /api/health`.
3. **Contract smoke test** with curl against the public URL, for every ✅ endpoint in `docs/API.md`
   (create device → create session → claim → challenge → verify with a fake telemetry → session status → judge).
   Note which ones are still 🟡/stubbed.
4. **Web:** `/play`, `/bank`, `/judge` load on the public URL (also after refresh). `/play` works in a phone browser (camera prompt).
5. **App** (ask the user to do these on the Android phone, you can't): app opens, reaches `/api/health`,
   scans the QR from `/bank`, WebView game starts with camera, result comes back to `/bank`.
6. **Bots:** `make bot` and the in-browser bots still come out `bot`/tarpitted.

## Report
| link | status (✅ / 🟡 stub / ❌) | owner | what's needed |
|---|---|---|---|

Then: the single most important blocker, and who should take it. Keep it short — people are tired.
