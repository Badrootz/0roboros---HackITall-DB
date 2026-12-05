---
name: api-contract
description: Change or check the shared API contract between backend (P1), web (P2) and the Android app (P3) — docs/API.md and its code mirrors. Use whenever an endpoint, request/response field, session status, WebView message or signal payload is added, renamed or changed, or when two parts don't agree on a shape.
---

# API contract

Three people build against `docs/API.md`. A silent change breaks someone else's part at 3 AM.

## Mirrors (keep identical)
| where | what |
|---|---|
| `docs/API.md` | source of truth (human-readable) |
| `backend/app/models.py` | Pydantic models |
| `frontend/src/lib/api.ts` | TS types + fetch helpers (web) |
| `mobile/src/api.ts` | TS types + fetch helpers (app) — create it if missing |

## To change the contract
1. Edit `docs/API.md` first (mark new things 🟡 until implemented, ✅ when done).
2. Update every mirror that already exists, in the **same commit**. Prefer **adding** fields over renaming/removing;
   if you must break something, keep the old field working until the other owner has switched.
3. If a mirror lives in another role's folder, change only the types/helpers there — not their screens — and tell the user.
4. Run what you can: `make test` (backend + web build), `cd mobile && npm run typecheck`.
5. End with a 2-line note the user can paste to the team: what changed, who must update what.

## To check the contract
Compare all mirrors against `docs/API.md` and list mismatches as a table: endpoint · field · API.md · backend · web · app.
For a live check against the running backend, `curl` the endpoints (see `integration-check`).
