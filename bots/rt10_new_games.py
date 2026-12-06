"""Red-team part 2 — the new games (rune, light) and a pure API bot with no camera at all.

Local backend on a throwaway DB only (see rt_common.py). Every "player" here is a script:
  rune  linear   constant speed along the rune (+ shake)
        law      knows the two-thirds power law, slows in curves (+ random shake)
        model    knows the law AND drifts off the line smoothly (= backend/tests/test_rune.py "human")
        wrong    a model drawing made for ANOTHER seed (a replayed rune)
  light photo    skin colour drifts, no reflection, no signs
        replay   a real-looking light check recorded under another session's colours + signs
        signbot  the right signs, but the "face" doesn't reflect
        forged   reads the challenge seed, re-creates the colour schedule + signs from the public
                 game code, and SENDS skin colours that follow it (no camera, no face)
  e2e   a fresh "device" that is only an API script: claims €500 sessions and plays whatever game
        the server picks with the model players from backend/tests (no camera, no hand, no app).
"""

from rt_common import check, http, new_session, real_status, register, sim_player, summary

N = 10


def oracle(kind: str, player: str, seed_shift: int = 0) -> list[str]:
    """No session: /api/verify still returns the verdict (the open "free oracle" from part 1)."""
    out = []
    for _ in range(N):
        c = http.get("/api/challenge", params={"kind": kind}).json()
        ev = sim_player(kind, c["seed"] + seed_shift, player)
        out.append(http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": ev}).json()["verdict"])
    return out


def light(player: str) -> list[str]:
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
    from tests.test_light import simulate

    out = []
    for _ in range(N):
        c = http.get("/api/challenge", params={"kind": "light"}).json()
        kind = {"forged": "face"}.get(player, player)  # "forged" = the honest-face model, computed by a script
        ev = [e.model_dump() for e in simulate(c["seed"], kind, 15, rng_seed=c["seed"] % 1000)]
        out.append(http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": ev}).json()["verdict"])
    return out


def tally(v: list[str]) -> str:
    return f"human {v.count('human')} · unsure {v.count('unsure')} · bot {v.count('bot')} (of {len(v)})"


print("10a. Rune — scripted players")
for p, want_block in [("linear", True), ("law", True), ("human", False)]:
    v = oracle("rune", p)
    name = {"human": "model (law + smooth drift)"}.get(p, p)
    check(f"rune: {name}", v.count("human") > 0, tally(v))
v = oracle("rune", "human", seed_shift=1)
check("rune: a drawing made for another seed (replay)", v.count("human") > 0, tally(v))

print("\n10b. Light check — scripted players")
for p in ["photo", "replay", "signbot", "forged"]:
    v = light(p)
    check(f"light: {p}", v.count("human") > 0, tally(v))

print("\n10c. Session: the server picks the game — can the bot pick another?")
_, auth = register("rt10 kind")
sid = new_session()
http.post(f"/api/sessions/{sid}/claim", headers=auth)
mine = http.get("/api/challenge", params={"session": sid}, headers=auth).json()["kind"]
other = "light" if mine != "light" else "rune"
r = http.get("/api/challenge", params={"session": sid, "kind": other}, headers=auth)
check(f"session asks {mine}, bot fetches {other}", r.status_code == 200, f"HTTP {r.status_code}")

print("\n10d. End to end: an API script with no camera approves €500 transfers")
statuses = []
for i in range(6):
    _, auth = register(f"rt10 api-only {i}")
    for _ in range(4):  # a few sessions per device: tutorial games first, then the rotation
        sid = new_session(500)
        claim = http.post(f"/api/sessions/{sid}/claim", headers=auth).json()
        if claim.get("decision") != "allow":
            c = http.get("/api/challenge", params={"session": sid}, headers=auth).json()
            ev = sim_player(c["kind"], c["seed"], "human")
            http.post("/api/verify", headers=auth,
                      json={"challenge_id": c["id"], "session_id": sid, "telemetry": ev})
            kind = c["kind"]
        else:
            kind = "-"
        statuses.append((kind, real_status(sid)))
ok = [s for s in statuses if s[1] == "allowed"]
by_kind = {}
for k, s in statuses:
    by_kind.setdefault(k, []).append(s)
detail = " · ".join(f"{k}: {sum(x == 'allowed' for x in v)}/{len(v)} allowed" for k, v in by_kind.items())
check("API script, no camera, model players", len(ok) > 0, f"{len(ok)}/{len(statuses)} allowed — {detail}")

print("\n10e. Still open from part 1?")
c = http.get("/api/challenge", params={"kind": "rune"}).json()
v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": sim_player("rune", c["seed"], "linear")}).json()
check("free scoring oracle (verify without a session shows the score)", "human_score" in v, str({k: v[k] for k in v if k != "signals"}))
r = http.get("/api/judge/devices")
check("GET /api/judge/devices without a key", r.status_code == 200, f"HTTP {r.status_code}")

summary("Red team part 2")
