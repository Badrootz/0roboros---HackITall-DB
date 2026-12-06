"""Shared helpers for the red-team scripts (bots/rt*.py). Local backend only — never the shared URL.

Start one on a throwaway DB first:
    cd backend && OROBOROS_DB=/tmp/rt.db .venv/bin/uvicorn app.main:app --port 8011
then:  backend/.venv/bin/python bots/rt1_api_bypass.py [http://127.0.0.1:8011]
"""

import random
import sys
from urllib.parse import urlparse

import httpx

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://127.0.0.1:8011"
if urlparse(BASE).hostname not in ("127.0.0.1", "localhost"):
    sys.exit("red-team scripts run against a LOCAL backend only (temp OROBOROS_DB)")

http = httpx.Client(base_url=BASE, timeout=10)
SITE_SECRET = "dev-only-lumen-secret"  # dev default of OROBOROS_SITE_KEYS (lumen-bank)
results: list[tuple[str, bool, str]] = []  # (check, attacker won?, detail)


def check(name: str, attacker_won: bool, detail: str = "") -> None:
    results.append((name, attacker_won, detail))
    print(f"  {'LEAK/PASS' if attacker_won else 'blocked  '}  {name}  {detail}")


def summary(title: str) -> None:
    won = sum(1 for _, w, _ in results if w)
    print(f"\n{title}: {won} of {len(results)} attacks got through")


def register(model: str = "rt-bot", **extra) -> tuple[str, dict]:
    d = http.post("/api/devices", json={"platform": "android", "model": model, **extra}).json()
    return d["device_id"], {"Authorization": f"Bearer {d['device_token']}"}


def new_session(amount: float = 500) -> str:
    body = {"site": "lumen-bank", "action": "transfer", "amount": amount}
    return http.post("/api/sessions", json=body).json()["session_id"]


def real_status(sid: str) -> str:
    """What the site's server learns (siteverify) — the truth."""
    r = http.post(
        "/api/siteverify",
        json={"session_id": sid},
        headers={"Authorization": f"Bearer {SITE_SECRET}"},
    )
    return r.json()["status"]


def jittery_events(n: int = 80, seed: int = 0) -> list[dict]:
    """Cheapest fake telemetry: random pointer events at irregular times. No game played."""
    rng = random.Random(seed)
    t, out = 0.0, []
    for _ in range(n):
        t += rng.uniform(5, 60)
        out.append(
            {"t": round(t), "type": "pointer", "data": {"x": rng.random(), "y": rng.random()}}
        )
    return out


def straight_line(n: int = 300) -> list[dict]:
    """A dumb bot: frames at a perfect 16 ms with the cursor parked — should score bot."""
    return [
        {"t": i * 16, "type": "frame", "data": {"bx": 0.0, "by": 0.0, "ux": 0.0, "uy": 0.0}}
        for i in range(n)
    ]


def phone_motion(n: int = 120, frozen: bool = False, seed: int = 0) -> list[dict]:
    rng = random.Random(seed)
    g = (0.0, 9.80665, 0.0)
    return [
        {
            "t": 33 * i,
            "type": "motion",
            "data": {
                k: round(v + (0 if frozen else rng.gauss(0, 0.03)), 3)
                for k, v in zip(("ax", "ay", "az"), g, strict=True)
            },
        }
        for i in range(n)
    ]


def days_back(n: int) -> list[str]:
    from datetime import date, timedelta

    return [(date.today() - timedelta(days=i)).isoformat() for i in range(n)]


def sim_player(kind: str, seed: int, player: str = "human") -> list[dict]:
    """Telemetry from backend/tests' simulators — a stand-in for a real person (or a perfect bot)."""
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
    from tests import sim_sword, sim_tilt_ball, test_light, test_rune

    if kind == "light":  # a face that reflects the screen + makes the signs / a sign bot
        light = {"human": "face", "calm": "face"}.get(player, "signbot")
        return [e.model_dump() for e in test_light.simulate(seed, light, rng_seed=seed)]
    sim = {"tilt-ball": sim_tilt_ball, "sword": sim_sword, "rune": test_rune}[kind]
    return [e.model_dump() for e in sim.simulate(seed, player, rng_seed=seed)]


def play_session(auth: dict, sid: str, player: str = "human", extra: list[dict] | None = None) -> None:
    """Claim + play the game the server picked for this session."""
    claim = http.post(f"/api/sessions/{sid}/claim", headers=auth).json()
    if claim.get("decision") == "allow":
        return
    c = http.get("/api/challenge", params={"session": sid}, headers=auth).json()
    body = {"challenge_id": c["id"], "session_id": sid, "telemetry": sim_player(c["kind"], c["seed"], player) + (extra or [])}
    http.post("/api/verify", json=body, headers=auth)


def judge_entry(device_id: str) -> dict | None:
    for d in http.get("/api/judge/devices").json():
        if d["device_id"] == device_id:
            return d
    return None

