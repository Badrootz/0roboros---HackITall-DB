# 0roboros

**The Final CAPTCHA — What makes us human?**
Deutsche Bank Romania hackathon · team of 3 · deadline **Sun 12-06, 11:30**

> Everything here is a draft that moves fast. If something's out of date, fix it.

---

## The idea

> *A CAPTCHA you don't solve once — a hidden trust factor you build by living like a human.*

- **0roboros app (Android)** builds a hidden **trust factor** per device over time:
  how you play our camera games, your daily routine (GPS summarised on the phone), the people you meet (Bluetooth).
- **Sites** (demo: fictional *Lumen Bank*) show a **QR** → you scan it with the app → biometric → maybe a quick game → the site gets a decision.
- **Games** score *how* you play, not whether you win: *"We don't check if you got it right — we check how you got it wrong."*
- **Bots** get a fake "success" (**tarpit**) — never a clear "no" they could learn from.

| doc | what |
|---|---|
| [`docs/PLAN.md`](docs/PLAN.md) | **who builds what (P1/P2/P3), timeline, demo script** |
| [`docs/API.md`](docs/API.md) | **the contract between backend, web and app** |
| [`docs/DECISIONS.md`](docs/DECISIONS.md) · [`docs/IDEAS.md`](docs/IDEAS.md) | what we decided and why · parked ideas |

---

## Who does what

| role | folder | |
|---|---|---|
| **P1** Backend & trust | `backend/` | SQLite, endpoints, trust engine, tarpit, demo seed, HTTPS URL |
| **P2** Web, demo & pitch | `frontend/` | `/play` (games for the app), sword game, `/bank`, `/judge`, recordings, pitch + backup video |
| **P3** Android app | `mobile/` | QR scan, biometrics, WebView, GPS summary, Bluetooth → [`mobile/README.md`](mobile/README.md) |

Stay in your folder; shared contract changes go through `docs/API.md` (Claude skill `api-contract`).

---

## Setup

Needs Python 3.11+, Node 20+. Phones need the HTTPS tunnel: `cloudflared` (Mac: `brew install cloudflared`, Windows: `winget install Cloudflare.cloudflared`).

**Mac / Linux**
```bash
make dev        # first run installs everything, then backend :8000 + web :5173
make tunnel     # second terminal: HTTPS link for phones
```

**Windows** (PowerShell, no `make`)

Tools, once (then **close and reopen the terminal** so PATH updates):
```powershell
winget install OpenJS.NodeJS.LTS          # node + npm (web + app)
winget install Cloudflare.cloudflared     # HTTPS tunnel for phones
# only for building the Android app (P3, or anyone who builds it):
winget install Microsoft.OpenJDK.17       # Gradle needs JDK 17 (not 21/23)
winget install Google.AndroidStudio       # open it once → setup wizard downloads the Android SDK
[Environment]::SetEnvironmentVariable("JAVA_HOME", "C:\Program Files\Microsoft\jdk-17.<version>-hotspot", "User")
[Environment]::SetEnvironmentVariable("ANDROID_HOME", "$env:LOCALAPPDATA\Android\Sdk", "User")
# + add %LOCALAPPDATA%\Android\Sdk\platform-tools to the user PATH (for adb)
```

Project:
```powershell
# backend
python -m venv backend\.venv
backend\.venv\Scripts\pip install -r backend\requirements.txt
cd backend; .venv\Scripts\uvicorn app.main:app --reload --port 8000
# web (second terminal)
cd frontend; npm install; npm run dev
# hand model (once, ~8 MB) — or skip: the app then loads it from Google
mkdir frontend\public\models -Force; curl.exe -L -o frontend\public\models\hand_landmarker.task https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task
# tunnel (third terminal)
cloudflared tunnel --url http://localhost:5173
```

**Android app** → [`mobile/README.md`](mobile/README.md) (Android Studio + `npx expo run:android`).

Open http://localhost:5173. Python too old on Mac? `brew install python@3.12` → `make dev PYTHON=python3.12`.

| command (Mac/Linux) | |
|---|---|
| `make test` | backend tests + web build |
| `make demo` | build + serve everything on :8000 → `make tunnel PORT=8000` |
| `make share` | P1's Mac only: build + serve on :8000 at the **shared URL** (Tailscale Funnel) |
| `make reset-demo` | P1's Mac: clean `/judge` before the demo (backup + wipe + demo data); `DEVICE=d_xxx` keeps the demo phone |
| `make bot` | naive API bot — should get `verdict: bot` |
| `make mobile` / `make android` | Metro for the app / build + install on the phone |
| `make clean` | delete installed deps |

### Shared URL

**https://oroboros.taila0b243.ts.net** — one fixed HTTPS URL for everyone: laptops, the Android phone, the app's WebView (camera works,
no warning page). Served from P1's Mac with `make share` (Tailscale Funnel), so it's up only while that runs.

- **Use it:** nothing to install. App: `EXPO_PUBLIC_API_URL=https://oroboros.taila0b243.ts.net` in `mobile/.env`, then restart Metro.
  Pages: `https://oroboros.taila0b243.ts.net/bank`, `/play`, `/judge`, `/phone`. Health: `https://oroboros.taila0b243.ts.net/api/health`.
- **Down?** Ask P1 (Mac asleep, or `make share` not running). Your own work still runs locally with `make dev`.
- **Serve it (P1's Mac, once):** `brew install --formula tailscale` → `sudo brew services start tailscale` →
  `sudo tailscale up --hostname=oroboros --operator=$USER` → admin console: MagicDNS + HTTPS Certificates on →
  `tailscale funnel 8000` once to approve Funnel → from then on just `make share` (Ctrl-C stops the URL too).
- Only one machine serves this URL. Another laptop running Funnel gets a *different* URL (its own tailnet).

### Reset the demo data (before a rehearsal / the demo)

`make reset-demo DEVICE=d_xxx` on P1's Mac, `make share` can keep running. It backs up the DB to
`backend/data/oroboros-<timestamp>.db.bak`, empties it, keeps only the demo phone (`d_xxx`, same token, so the app stays
logged in) and seeds: the phone becomes **Edy** (a week of history), Mihai + Ioana (met Edy), Emulator bot, 3 farm
phones, New phone. Find `d_xxx` on `/judge` (the phone's model name; after the reset it shows as **Edy**). Without `DEVICE` every real phone is logged out.
Expected on `/judge` and at the next claim: demo phone **allow** at €500 (a 20% spot-check can still ask for a game),
**€1500 → game** · New phone → tutorial game · Emulator bot → tarpit · farm phones → people "suspicious", no allow.
Undo: stop `make share`, copy the `.bak` back over `backend/data/oroboros.db`, start it again.

### Recording real players (to tune the scoring)

1. Open http://localhost:5173 (or the tunnel URL), pick a game, type a code for the player (`p01`, `p02`, … — **no real names**), play with the camera.
2. After the result press **Save recording ⬇** → a JSON lands in Downloads. Also save a few bot runs (*Watch a sneaky bot try*).
3. Put all files in a `recordings/` folder at the repo root (git-ignored — **never commit them**, they are real people's hand movements) and give them to P1.
4. P1: `cd backend` → `.venv/bin/python -m scripts.rescore ../recordings` (Windows `.venv\Scripts\python`) prints each game with today's
   scorer; change thresholds in `app/scoring/`, run again, see who flips. `--csv out.csv` for a spreadsheet.

Only hand-point coordinates and game frames are saved — never video. The button exists only on the demo page, not in the app flow.

### Try the current demo (web)

| page | what | try it |
|---|---|---|
| `/` | game demo — pick *Ring in the wind* or *Catch the sword*, play or watch bots | http://localhost:5173 |
| `/bank` | **Lumen Bank** (fictional) — transfer → QR → waits for the phone → result | http://localhost:5173/bank?mock |
| `/play?session=…&kind=…` | what the Android app opens in its WebView (game, no verdict shown) | http://localhost:5173/play?session=test&kind=sword |
| `/judge` | judge dashboard: hidden trust per device, tarpitted sessions | http://localhost:5173/judge?mock |
| `/phone` | **web phone** = test stand-in for the Android app: register → paste the code from `/bank` → claim → game played by you (camera) or a bot | http://localhost:5173/bank?dev → "open web phone ↗" under the QR |

`?mock` = fake backend in the browser for sessions + judge (until P1's endpoints exist). On `/bank?mock`
two buttons under the QR pretend a human phone or a bot scanned it — the bot is told "success" (tarpit),
`/judge?mock` in another tab shows the truth.

On `/`:
- **Prove you're human ✋** → allow the camera, raise one hand. A blue ring follows your hand and is tied to the ball by a string (it only pulls when taut); wind pushes the ball away and every other gust the ring jumps somewhere else, you pull the ball back in. Video never leaves the browser.
- **Bots:** *Watch a bot try* → `Bot`. *Sneaky bot* (fake 250 ms delay + jitter) → `Bot`.
- Score = reaction delay to gusts / ring jumps, how uneven it is, hand-like vs. jittery motion, corrections, exploring at the start, environment checks.
- `?dev` in the URL shows the old mouse / phone-tilt modes.

---

## Repo

```
backend/     FastAPI — routers/ (challenges, devices, sessions, signals, judge) · scoring/ (game scores) · trust/ (to build) · models.py
frontend/    Vite + React + TS + Tailwind — src/pages/ (Home, Bank, Play, Judge) · src/games/ (canvas games)
             · src/lib/ (api, mock, hand tracking, telemetry)
mobile/      Expo Android app "0roboros" (dev build)
bots/        attackers we run against ourselves
docs/        PLAN · API · DECISIONS · IDEAS · PRIOR-ART
.claude/     Claude Code setup (below)
CLAUDE.md    context Claude reads in every session (mobile/ has its own too)
```

---

## Claude Code

Already in the repo — run `claude` from the **root** (that's where the hooks live). Tell it your role (P1/P2/P3).

- **CLAUDE.md** — the idea, who owns what, rules (privacy, tarpit, fictional bank)
- **Hooks** — auto-format after edits (ruff / prettier, backend + web + app) · blocks editing `.env`, keys, keystores
- **Skills**
  - `next-task` — "what's next for me?" → picks your next item from the queue in `docs/PLAN.md`, claims it, starts it
  - `api-contract` — change the shared contract without breaking the others
  - `integration-check` — checkpoint test of the whole chain (18:30 · 21:00 · 01:00 · 08:30)
  - `add-challenge` — new mini-game end to end (game + scorer + bot)
  - `telemetry-format` — game data + scoring
  - `red-team-captcha` — break our own system before the jury does (incl. QR/session & tarpit leaks)

---

## How we work

- Everyone on `main`. Small commits, `git pull --rebase` before every push, push at least hourly.
- **Commit messages explain themselves** (template in `CLAUDE.md`): what changed, how to try it, what the
  other roles must know or do. Read `git log` after pulling — that's the team's changelog.
- Finished something? Tick it in the **Status** table at the top of `docs/PLAN.md`.
- Never commit `.env`, `node_modules/`, `.venv/`, `mobile/android/`.
- Changed direction? One line in `docs/DECISIONS.md`, update this README.
- Working demo > clean code. Feature freeze **08:30**.

---

## Notes from testing (open ideas)

Playing against the sneaky bot (fake 250 ms delay + jitter) showed two human traits. **Partly done** (12-05): exploration, corrections after a gust and hand-like vs. white-noise motion are now scored; learning curve, seed-changed controls and sensor agreement are still ideas.

**1. Exploring at the start.** A human doesn't get the game right away. They wiggle the phone to learn how it reacts, on purpose or by accident. A bot plays its strategy from the very first frame.
- Score a **learning curve**: messy at the start, steadier at the end. A bot is either equally steady throughout or adds the same noise everywhere.
- Let the seed **change the controls** per session (e.g. an axis is inverted or the tilt is rotated 30°). Humans then have to explore, and that becomes measurable. A bot has to figure out the rule too, but it does it methodically, not messily (system identification → good pitch line).

**2. Coming back after a gust.** A human can't return to perfectly level or hold the phone perfectly still. The bot snaps back to equilibrium, and its noise is random frame to frame with no pattern.
- Human return: **overshoot, then small corrections**, not one smooth move.
- Human "level" **drifts** over time (tired hand, posture). Human noise has structure: slow drift + fine hand tremor.
- Phone only: **sensors must agree**. A bot faking orientation also has to fake the accelerometer consistently.

**Limits (say them in the pitch):** an attacker can record or model real human noise. Each signal raises the cost, it doesn't make bypassing impossible. Exploring fades with practice, which rotating rules counter. Tune thresholds on several people, not just one.

**Suggested order:** return/noise signals first (they use data we already send), then learning curve + seed-changed controls.
