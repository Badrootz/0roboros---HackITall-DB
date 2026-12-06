"""Dumbest possible attacker: skips the UI and posts perfectly regular fake telemetry.

It should be scored as a bot. Use it to sanity-check scoring and as the opening act of the demo.
Usage:  python bots/api_bot.py [base_url] [kind]
"""

import sys

import httpx

base = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000"
kind = sys.argv[2] if len(sys.argv) > 2 else "tilt-ball"

c = httpx.get(f"{base}/api/challenge", params={"kind": kind}).json()
telemetry = [
    {"t": i * 16, "type": "pointer", "data": {"x": 100 + i * 5, "y": 200}}  # straight line, 60 Hz
    for i in range(60)
]
r = httpx.post(f"{base}/api/verify", json={"challenge_id": c["id"], "telemetry": telemetry})
print(r.status_code, r.json())
