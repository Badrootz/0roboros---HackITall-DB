# bots/

Attackers we run against our own CAPTCHA. They're the demo's villains — and our test suite.

| bot | what it does | status |
|---|---|---|
| `api_bot.py` | skips the UI, posts perfectly regular fake telemetry | works |
| in-browser *bot* | perfect PD controller, reacts next frame (`frontend/src/games/tilt-ball/bots.ts`) | works → `bot` |
| in-browser *sneaky bot* | same + fixed 250 ms delay + jitter | works → `bot` (white-noise jitter) |
| browser bot (Playwright) | plays the real game in a browser, scripted/PID control | todo |
| LLM agent | screenshot → model → action loop | idea |

Browser bot setup when we need it: `pip install playwright && playwright install chromium`.
Use the `red-team-captcha` Claude skill to come up with new attacks.
