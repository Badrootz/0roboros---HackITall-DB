# Decisions

Short log, newest on top. Anything here can be reversed — just add a new line saying so.

| date | decision | why |
|---|---|---|
| 12-06 | **Light check** = the one liveness challenge (gestures + light), separate from the 3 games (those stay about randomness + human imperfection): 12 s of seeded screen colours (≤ 2 changes/s) the face must reflect (z vs 200 unseen schedules) + 3 seeded hand signs that must come after their command (≥ 300 ms, held 4 frames). z ≥ 4.5 and ≥ 2 signs → human; z < 1, or no signs without a clear reflection → bot; else unsure. From the light-captcha prototype: blink + "hand above head" dropped | laptop tests: face z 12.1, face under a flashlight z 11.0, a phone showing a photo z −1.2; replays of other sessions stay < 4.0 (200 simulated). A fixed correlation threshold (0.25) passes by chance at 15 fps; blink detection was unreliable at 15 fps and the raised hand leaves a phone's frame; colour changes inside the games would clash with their look |
| 12-06 | Third game **rune**: trace a seeded rune in the air with the index fingertip; scored on the two-thirds power law (slowing down in curves) + smooth drift off the line, not on accuracy | real games: 7/7 on unchanged shapes → human (β −0.21…−0.36); a constant-speed bot and a bot that knows the law → bot. Eye-tracking "firefly" tried first and dropped: on a phone the whole screen is in peripheral vision and the camera gives ~15 fps, so the decoy signal wasn't reliable |
| 12-05 | Phone-farm rule (×0.3 on `people`) needs **≥ 3 devices** created within one hour that only see each other | two friends who install the app together and meet are normal; a pair gains little anyway (a contact is worth the peer's own trust) |
| 12-05 | `people` = **reciprocal** BLE contacts only (both phones saw each other ±30 min), each counted once per 7 days, worth the peer's trust (2 trusted people = full); met nobody = neutral 0.3 + 14-day grace; only one-sided contacts = 0 | can't be faked by one phone claiming contacts; standing next to someone all day = one meeting; new users aren't punished |
| 12-05 | BLE kept (Q5 passed with 2 Androids); native **foreground service**, runs with the app closed; rotating id = HMAC(daily key, 15-min slot) | QR vouch not needed; contacts only count if collected passively, like a real life |
| 12-05 | Daily **step count** (phone pedometer) optional in the location summary; small part of `routine` (0.2 blend, full at 5000/day); missing = no penalty | cheap, privacy-friendly "a body carries this phone" signal; old app builds keep working |
| 12-05 | **Re-link after reinstall:** optional `hardware_id` (sha256 of ANDROID_ID + app salt, hashed again with a server pepper) → same device, new token; one hardware id = one device | a reinstall must not orphan the history; also stops farming many accounts on one phone |
| 12-05 | Tarpit only for a **sure** bot (bot verdict + score ≤ 0.2 / env flags / mocked GPS / two bot verdicts in a row); low trust alone → `challenge` / `step_up` | a clumsy or new human must never be silently blocked |
| 12-05 | Tarpit hardened: public session shows only `shown_as`, claim never says tarpit (decoy game), session verify = `{"ok": true}`, same response timing; the truth goes server-to-server (`/api/siteverify`) | nothing a bot can reach reveals that it was caught |
| 12-05 | Risk-based decisions: amount ≥ 1000 → game even when trusted; 20 % deterministic spot-check | trust shouldn't mean "never checked again"; high-value actions cost a game |
| 12-05 | 3-game **tutorial** (enrollment) right after register; `unsure` games there don't count | first data without feeling like a test; baseline for `consistency` |
| 12-05 | `make reset-demo` (backup + wipe + seed, `DEVICE=` keeps the demo phone logged in) | one command to a known `/judge` state before the demo |
| 12-05 | Shared URL `https://oroboros.taila0b243.ts.net` via **Tailscale Funnel** from P1's Mac (`make share`); no deploy, SQLite stays local | fixed HTTPS URL, free, no interstitial (ngrok has one), no domain needed (Cloudflare named tunnel); deploy would lose SQLite on restart. Cost: Mac must be on — fine for the hackathon; production = real host + real DB (say so in the pitch) |
| 12-05 | Sword game: 6 swords alternate sides, 2 seeded feints (wind throws the sword mid-fall); score = reaction + turning after feint + variability + residual-jitter smoothness | every sword forces a move; feints expose reaction to surprise; residual jitter catches "add noise" bots (sim: human 20/20, both bots 20/20 caught). Thresholds untested on real people |
| 12-05 | Commit messages follow the template in `CLAUDE.md` (area: what · how to try · For P1/P2/P3 · still missing) | teammates learn changes from `git log`, without asking |
| 12-05 | Pitch framing: the **app** is the product (generic anti-bot/anti-AI human signal); Lumen Bank is only one example site | verification isn't bank-specific; bank fits the jury |
| 12-05 | `/play` never shows the verdict, only "Thanks, all done" | tarpit rule: no feedback for bots |
| 12-05 | Web has a `?mock` fake backend (`frontend/src/lib/mock.ts`, localStorage) for sessions + judge | P2 can build/test before P1's endpoints; last-resort demo backup |
| 12-05 | No router library — `App.tsx` switches on `location.pathname` | 4 pages, no nested routes; FastAPI needs SPA fallback for them |
| 12-05 | **Trust factor** per device, hidden; sites get a decision; bots get tarpit (fake success) | longitudinal proof is much harder to fake than one puzzle; no feedback for attackers |
| 12-05 | **0roboros Android app** (Expo dev build, Android Studio); games run in a WebView of our web pages | GPS/Bluetooth need native; Android Studio works on all 3 laptops; BLE advertising works on Android |
| 12-05 | Verification via **QR** (site → app) | familiar from banking apps, easy to demo on a projector |
| 12-05 | GPS every 15 min, summarised on the phone; only daily scores sent | privacy (bank jury, GDPR) |
| 12-05 | Bluetooth timeboxed to 20:00, else QR vouch | one Android phone, iOS BLE advertising too limited |
| 12-05 | Demo bank is fictional ("Lumen Bank") | no real bank branding |
| 12-05 | Magnet control (hand/mouse = cursor pulling the ball), phone tilt unchanged | joystick-style hand control was chaotic & unintuitive in first tests |
| 12-06 | Tilt-ball = wind + jumping ring: 7 real gusts, the ring jumps on gusts 2, 4, 6 (that gust blows from the new spot toward the old one); response = pulling against the wind. Smoothness ramp 0.25–0.55 (was 0.15–0.45) | pure wind let gentle players barely react → "unsure" (p01); a jump forces a real hand move. Pure jumps had no wind on stage. Sim, 60 seeds: humans 120/120 human, sneaky bot 55/60 bot (rest unsure, never human); real hands smoothness 0.79–0.93, sneaky 0.2–0.35 |
| 12-06 | Magnet → rope control (pulls only when the string is taut, length 0.3), 7 gusts, reaction threshold 0.10 | a hand held still kept the ball on target with the magnet, so players stopped reacting and scored "unsure"; sim: still hand on target 0.80 → 0.41, players 0.93 |
| 12-05 | Camera hand control is the only input; mouse/tilt only behind `?dev` | a fallback = the attacker's way in; camera exists on laptops and phones |
| 12-05 | Hand tracking runs on device, only landmarks sent | privacy (bank, GDPR) |
| 12-05 | Scoring v2: + smoothness (veto), corrections, exploration | sneaky bot looked human on delay alone |
| 12-05 | First demo = tilt-ball (gusts + reaction scoring) | quickest way to show the "how you got it wrong" idea |
| 12-05 | Backend: Python + FastAPI | team knows it; easy to add audio/ML libs |
| 12-05 | Frontend: Vite + React + TS + Tailwind, games on `<canvas>` | most examples, fast to iterate |
| 12-05 | ~~Mobile-first, desktop fallback~~ → replaced by camera-only (see above) | |
| 12-05 | ~~No DB yet (in-memory store)~~ → **SQLite** (`backend/data/oroboros.db`, SQLModel), tokens stored as hashes only | trust needs history across days and restarts |
| 12-05 | Small, own Claude setup (CLAUDE.md, 2 hooks, 3 skills) | predictable, no third-party hooks |
