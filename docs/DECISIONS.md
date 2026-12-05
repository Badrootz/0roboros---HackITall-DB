# Decisions

Short log, newest on top. Anything here can be reversed — just add a new line saying so.

| date | decision | why |
|---|---|---|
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
