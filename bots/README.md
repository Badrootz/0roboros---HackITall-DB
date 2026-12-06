# bots/

Attackers we run against our own CAPTCHA. They're the demo's villains — and our test suite.

| bot | what it does | status |
|---|---|---|
| `api_bot.py` | skips the UI, posts perfectly regular fake telemetry | works |
| in-browser *bot* | perfect PD controller, reacts next frame (`frontend/src/games/tilt-ball/bots.ts`) | works → `bot` |
| in-browser *sneaky bot* | same + fixed 250 ms delay + jitter | works → `bot` (white-noise jitter) |
| browser bot (Playwright) | plays the real game in a browser, scripted/PID control | todo |
| LLM agent | screenshot → model → action loop | idea (latency argument in `docs/RED-TEAM.md`) |
| `stage_bot.py` (`make stage-bot`) | on stage: an emulator bot "sends" €4,000, every answer says success (tarpit) → then show `/judge`. `TRUTH=1` / `--truth` prints what really happened | demo |
| `rt1_api_bypass.py` | unknown/reused ids, easy `kind=baseline`, foreign challenge in a session, scoring oracle | red team (Q14) |
| `rt2_replay.py` | real recordings on new challenges: naive + seed-aware splice | red team (Q14) |
| `rt7_session_abuse.py` | double claim, other phone, other site, reuse, amount, relay (`--slow`: expiry) | red team (Q14) |
| `rt8_trust_farm.py` | emulator motion, mocked / faked GPS, 2- and 3-phone BLE farms | red team (Q14) |
| `rt9_tarpit_leaks.py` | tarpit vs real success: answers, status, timing, public endpoints | red team (Q14) |

Red-team scripts run only against a **local** backend on a throwaway DB (they refuse other hosts):
`cd backend && OROBOROS_DB=/tmp/rt.db .venv/bin/uvicorn app.main:app --port 8011`, then
`backend/.venv/bin/python bots/rt1_api_bypass.py`. Results: `docs/RED-TEAM.md`.

Browser bot setup when we need it: `pip install playwright && playwright install chromium`.
Use the `red-team-captcha` Claude skill to come up with new attacks.
