"""On stage: the attacker's terminal. A bot moves €4,000 at Lumen Bank and is sure it won.

It does what a real bot sees and nothing more: registers an "emulator phone", claims the QR session,
plays the game with a perfect controller, watches the bank page turn green and sends the transfer.
Every answer it gets says success. Then switch to /judge: the money never moved (tarpit).

    backend/.venv/bin/python bots/stage_bot.py                # against make share / make demo (:8000)
    backend/.venv/bin/python bots/stage_bot.py --truth        # + what the bank's server really did
    make stage-bot

Every run adds one bot device to the demo DB (shows up on /judge); `make reset-demo` clears it.
"""

import argparse
import sys
import time
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from tests import sim_sword, sim_tilt_ball, test_light, test_rune  # noqa: E402

GREEN, RED, DIM, BOLD, RESET = "\033[92m", "\033[91m", "\033[2m", "\033[1m", "\033[0m"
SIMS = {
    "tilt-ball": (sim_tilt_ball, "bot"),
    "sword": (sim_sword, "bot"),
    "rune": (test_rune, "linear"),
    "light": (test_light, "signbot"),
}

p = argparse.ArgumentParser()
p.add_argument("base", nargs="?", default="http://127.0.0.1:8000")
p.add_argument("--amount", type=float, default=4000)
p.add_argument("--truth", action="store_true", help="after the show: what the bank's server knows")
p.add_argument("--fast", action="store_true", help="no dramatic pauses")
args = p.parse_args()
http = httpx.Client(base_url=args.base, timeout=15)


def step(text: str, pause: float = 0.7) -> None:
    print(f"{DIM}›{RESET} {text}", end="", flush=True)
    if not args.fast:
        for _ in range(3):
            time.sleep(pause / 3)
            print(".", end="", flush=True)
    print()


def ok(text: str) -> None:
    print(f"  {GREEN}✓ {text}{RESET}")


print(f"\n{BOLD}  bot-farm v2 · target: Lumen Bank · transfer €{args.amount:,.0f}{RESET}\n")

step("opening the bank page, new transfer")
sid = http.post(
    "/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": args.amount}
).json()["session_id"]
ok(f"QR session {sid}")

step("booting an emulator phone")
dev = http.post("/api/devices", json={"platform": "android", "model": "Bot farm · emulator"}).json()
auth = {"Authorization": f"Bearer {dev['device_token']}"}
ok(f"registered {dev['device_id']}")

step("scanning the QR")
claim = http.post(f"/api/sessions/{sid}/claim", headers=auth).json()
ok(f"0roboros says: {claim['decision']} → play {claim['challenge_kind']}")

if claim["decision"] != "allow":
    c = http.get("/api/challenge", params={"session": sid}, headers=auth).json()
    sim, player = SIMS[c["kind"]]
    step(f"solving {c['kind']} with a perfect controller (reacts on the next frame)", 1.4)
    events = [e.model_dump() for e in sim.simulate(c["seed"], player, rng_seed=1)]
    frozen = [
        {"t": 33 * i, "type": "motion", "data": {"ax": 0.0, "ay": 9.807, "az": 0.0}}
        for i in range(200)
    ]
    r = http.post(
        "/api/verify",
        headers=auth,
        json={"challenge_id": c["id"], "session_id": sid, "telemetry": events + frozen},
    )
    ok(f"challenge submitted, server answered {r.json()}")

step("waiting for the bank page")
for _ in range(20):
    shown = http.get(f"/api/sessions/{sid}").json()["shown_as"]
    if shown != "pending":
        break
    time.sleep(0.5)
ok(f"bank page shows: {shown.upper()}")

balance = http.get("/demo-bank/balance").json()["balance"]
step("sending the transfer")
t = http.post("/demo-bank/transfer", json={"session_id": sid, "amount": args.amount})
shown = t.json().get("shown", t.status_code)  # all the bot's browser ever looks at
ok(f"transfer: {str(shown).upper()}")

line = f"   BOT WINS  ·  €{args.amount:,.0f} sent  ·  0 humans   "
print(f"\n{GREEN}{BOLD}  ┌{'─' * len(line)}┐")
print(f"  │{line}│")
print(f"  └{'─' * len(line)}┘{RESET}")
print(f"{DIM}  (presenter: now show /judge){RESET}\n")

if args.truth:
    after = http.get("/demo-bank/balance").json()["balance"]
    print(f"{RED}{BOLD}  what Lumen Bank's server really did:{RESET}")
    real = t.json().get("real")
    told = {"blocked_for_review": "tarpit (sure bot)", "done": "allowed", "denied": "denied"}.get(
        real, real
    )
    print(f"{RED}  0roboros told it: {told} · transfer: {real}")
    print(
        f"  balance €{balance:,.0f} → €{after:,.0f}  ·  money moved: €{balance - after:,.0f}{RESET}\n"
    )
