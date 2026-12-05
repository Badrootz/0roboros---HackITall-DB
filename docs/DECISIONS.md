# Decisions

Short log, newest on top. Anything here can be reversed — just add a new line saying so.

| date | decision | why |
|---|---|---|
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
| 12-05 | Camera hand control is the only input; mouse/tilt only behind `?dev` | a fallback = the attacker's way in; camera exists on laptops and phones |
| 12-05 | Hand tracking runs on device, only landmarks sent | privacy (bank, GDPR) |
| 12-05 | Scoring v2: + smoothness (veto), corrections, exploration | sneaky bot looked human on delay alone |
| 12-05 | First demo = tilt-ball (gusts + reaction scoring) | quickest way to show the "how you got it wrong" idea |
| 12-05 | Backend: Python + FastAPI | team knows it; easy to add audio/ML libs |
| 12-05 | Frontend: Vite + React + TS + Tailwind, games on `<canvas>` | most examples, fast to iterate |
| 12-05 | ~~Mobile-first, desktop fallback~~ → replaced by camera-only (see above) | |
| 12-05 | No DB yet (in-memory store) | add SQLite only if we need persistence |
| 12-05 | Small, own Claude setup (CLAUDE.md, 2 hooks, 3 skills) | predictable, no third-party hooks |
