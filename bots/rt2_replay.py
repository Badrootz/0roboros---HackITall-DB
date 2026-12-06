"""Red-team 2 — replay: submit a real human's recording (backend/tests/real_games) for a new challenge.

naive  = the recording as is.
splice = seed-aware: the challenge hands out its `seed`, the game code is public, so the attacker
         re-creates the gust schedule and cuts the human's real reaction around each old gust onto
         each new gust, rotated to the new wind direction (tilt-ball only).
"""

import json
import math
import sys
from pathlib import Path

from rt_common import check, http, new_session, real_status, register, sim_player, summary

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.models import TelemetryEvent  # noqa: E402
from app.scoring.tilt_ball import gust_schedule, recording_options, target_spots, wind_dirs  # noqa: E402

print("2. Replay")
recs = [json.loads(p.read_text()) for p in sorted((ROOT / "backend/tests/real_games").glob("*.json"))]
recs = [r for r in recs if r["player"] == "hand"]


def verify(kind, events, session=False):
    if not session:
        c = http.get("/api/challenge", params={"kind": kind}).json()
        v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": events}).json()
        return v["verdict"], v["signals"].get("on_target", v["signals"].get("catches"))
    _, auth = register("rt2 replay")
    # the server picks the session's game (tilt-ball -> sword -> rune by games played): throwaway
    # games first so the rotation lands on the recording's game
    for _ in range(["tilt-ball", "sword", "rune"].index(kind)):
        c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
        http.post("/api/verify", headers=auth,
                  json={"challenge_id": c["id"], "telemetry": sim_player("tilt-ball", c["seed"])})
    sid = new_session()
    http.post(f"/api/sessions/{sid}/claim", headers=auth)
    c = http.get("/api/challenge", params={"session": sid}, headers=auth).json()
    assert c["kind"] == kind, c
    http.post("/api/verify", json={"challenge_id": c["id"], "session_id": sid, "telemetry": events},
              headers=auth)
    return real_status(sid), None


TRIES = 6  # every challenge has a new random seed, so a replay is a lottery: count the wins
for r in recs:
    got = [verify(r["kind"], r["events"]) for _ in range(TRIES)]
    wins = [v == "human" for v, _ in got]
    seen = sorted(round(x, 2) for _, x in got if x is not None)
    check(f"naive replay {r['tag']} ({r['kind']}, was {r['verdict']})", any(wins),
          f"-> human in {sum(wins)} of {TRIES} new challenges (on_target/catches {seen})")
    st = [verify(r["kind"], r["events"], session=True)[0] for _ in range(3)]
    check(f"naive replay {r['tag']} in a session", "allowed" in st, f"-> siteverify {st}")


def splice(rec, seed):
    """Human reaction windows from the old schedule, pasted + rotated onto the new one."""
    events = [TelemetryEvent(**e) for e in rec["events"]]
    opts = recording_options(rec["seed"], events)
    old, _ = gust_schedule(rec["seed"], opts["gust_count"])
    old_dirs = wind_dirs(old, "wind")
    new, duration = gust_schedule(seed)
    new_dirs, spots = wind_dirs(new), target_spots(new)
    frames = [e for e in rec["events"] if e["type"] == "frame"]
    ft = [f["t"] for f in frames]

    def at(t):  # recorded frame nearest to t
        lo, hi = 0, len(ft) - 1
        while lo < hi:
            mid = (lo + hi) // 2
            lo, hi = (mid + 1, hi) if ft[mid] < t else (lo, mid)
        return frames[lo]["data"]

    out, t, cur = [], 0.0, (0.0, 0.0)
    while t < duration:
        i = max((k for k, g in enumerate(new) if g["t"] - 600 <= t), default=None)
        if i is None:
            src = at(t)
            cur = (src["ux"], src["uy"])
        else:
            j = i % len(old)
            a = math.atan2(new_dirs[i][1], new_dirs[i][0]) - math.atan2(old_dirs[j][1], old_dirs[j][0])
            base, src = at(old[j]["t"] - 600), at(old[j]["t"] + (t - new[i]["t"]))
            dx, dy = src["ux"] - base["ux"], src["uy"] - base["uy"]
            tx, ty = spots[i - 1] if i else (0.0, 0.0)  # stand on the previous ring, react from there
            cur = (tx + dx * math.cos(a) - dy * math.sin(a), ty + dx * math.sin(a) + dy * math.cos(a))
        tgt = next((spots[k] for k in range(len(new) - 1, -1, -1) if t >= new[k]["t"]), (0.0, 0.0))
        out.append({"t": round(t), "type": "frame", "data": {
            "bx": tgt[0], "by": tgt[1], "ux": round(cur[0], 3), "uy": round(cur[1], 3),
            "tx": tgt[0], "ty": tgt[1]}})
        t += 16.7
    return [e for e in rec["events"] if e["type"] == "env"][:1] + out


for r in [r for r in recs if r["kind"] == "tilt-ball"]:
    out = []
    for _ in range(TRIES):
        c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
        v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": splice(r, c["seed"])}).json()
        out.append(v)
    wins = sum(v["verdict"] == "human" for v in out)
    check(f"seed-aware splice of {r['tag']} (tilt-ball)", wins > 0,
          f"-> human in {wins} of {TRIES}, on_target {out[0]['signals'].get('on_target')}")

summary("Replay")
