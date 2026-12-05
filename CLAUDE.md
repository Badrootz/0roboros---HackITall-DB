# 0roboros — The Final CAPTCHA

Hackathon project (Deutsche Bank Romania, deadline **12-06 11:30**, team of 3). Theme: "The Final CAPTCHA — What makes us human?"

**The idea:** a hidden **trust factor** per device, built over time by the **0roboros Android app**
(how you play our camera games, your daily routine, the people you meet). Sites (demo: fictional
"Lumen Bank") verify via QR → app → decision. Bots get a fake success (tarpit), never a clear "no".

**Things change fast.** Before big work read `docs/PLAN.md` and **take your next item from its "Next up" queue**
(mark 🔨 when you start, ✅ when done), plus `docs/API.md` (the contract between the three parts) and
`docs/BRIEF.md` (official task).
If code and docs disagree, trust the code and update the docs.

## Who owns what — ask which role the user has if it's unclear

| role | folder | builds |
|---|---|---|
| P1 Backend & trust | `backend/` | SQLite, endpoints, trust engine, tarpit, demo seed, HTTPS URL |
| P2 Web, demo & pitch | `frontend/` | `/play` (WebView games), sword game, `/bank` (Lumen Bank), `/judge`, real-user recordings, pitch deck + backup video |
| P3 Android app | `mobile/` | Expo app: QR scan, biometrics, WebView, GPS summary, Bluetooth |

- Work inside **your** folder. Before editing another role's folder, say so to the user (they'll tell the owner).
- **Shared contract files:** `docs/API.md`, `backend/app/models.py`, `frontend/src/lib/api.ts`, `mobile/src/api.ts`.
  Change them only with the `api-contract` skill (all mirrors in one commit + note for the team).
- Until an endpoint exists, code against `docs/API.md` (stub/mocked responses are fine).

## Priorities
1. A working demo beats clean code. No refactors, no abstractions "for later".
2. Keep everything runnable after every change (`make test` / `npm run typecheck` in `mobile/`).
3. Small commits on `main`, `git pull --rebase` before pushing. Three people push to the same repo.
4. **Docs follow code:** after finishing a step, update the status icons in `docs/API.md` (🟡 → 🔶 stub → ✅ real)
   and update your row in the Status table at the top of `docs/PLAN.md` — in the same commit.

## Stack
- `backend/` FastAPI (Python 3.11+). `app/main.py`; API in `app/routers/`; scoring in `app/scoring/`; trust in `app/trust/`.
- `frontend/` Vite + React + TS + Tailwind. Pages in `src/pages/` (`Home` = `/`, `Bank` = `/bank`, `Play` = `/play`,
  `Judge` = `/judge`), picked by a tiny path router in `src/App.tsx`. Games in `src/games/` on `<canvas>`; hand tracking
  `src/lib/hand.ts`; API client `src/lib/api.ts`; fake backend for sessions + judge in `src/lib/mock.ts` (add `?mock` to the URL).
- `mobile/` Expo (React Native, Android, dev build). See `mobile/CLAUDE.md`.
- `bots/` our own attackers for testing and the demo.

## Commit messages — teammates read them instead of asking
Three people (and their Claudes) learn what changed **from `git log` only**. Every commit:
```
<area>: <what changed, short>            ← area = backend | frontend | mobile | docs | bots

What works now + how to try it (URL / command).
For P1: … / For P2: … / For P3: …   ← only if another role must do or know something
Still missing / mocked: …
```
- One topic per commit. If the contract changed, say which endpoint/field and that `docs/API.md` is updated.
- Write it in English (the docs are English). End with the attribution line Claude Code adds.
- After pushing, the user may paste the "For P…" lines to the team chat — keep them self-contained.

## Commands
Mac/Linux: `make dev` (8000 + 5173) · `make test` · `make demo` · `make tunnel` · `make bot` · `make mobile`.
Windows (no make): see "Setup" in `README.md` for the raw commands. Before saying frontend work is done:
`cd frontend && npm run build` (type-checks + builds). Backend: `cd backend && .venv\Scripts\python -m pytest -q`.

## Rules
- Game state lives in canvas/JS only — never render positions/answers into the DOM (bots read the DOM).
- Randomness comes from the server `seed`, not `Math.random()`, so the server knows what the user saw.
- Privacy: video never leaves the device (only hand landmarks); GPS is summarised on the phone (no coordinates sent); never store raw audio/video.
- The trust score is never shown to users or sites — only `/judge` (demo) sees it. Tarpitted sessions look like success to the site.
- Camera, sensors and microphone need HTTPS (localhost is fine) — phones go through the tunnel URL.
- Demo bank is fictional ("Lumen Bank"); never use real bank names or logos.
- Don't edit `.env` files; ask the user.

## Skills in this repo
`next-task` (pick + claim your next queue item) · `api-contract` (change the shared contract safely) · `integration-check` (checkpoint test of the whole flow) ·
`add-challenge` (new mini-game end to end) · `telemetry-format` (game data + scoring) · `red-team-captcha` (attack our own system)
