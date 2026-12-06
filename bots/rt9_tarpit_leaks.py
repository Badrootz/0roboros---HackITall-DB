"""Red-team 9 — tarpit leaks: can a bot tell "tarpit" (fake success) from a real success?

H = a session that really ends `allowed` (a simulated human plays the server's game — stand-in for a person)
T = a sure bot (a game with < 100 frames scores 0.0): its sessions end `tarpit`, shown as success.
"""

import statistics
import time

from rt_common import check, http, judge_entry, new_session, real_status, register, sim_player, summary

print("9. Tarpit leaks")
N = 15


def run(auth, telemetry=None, amount=40):
    sid = new_session(amount)
    t0 = time.perf_counter()
    cr = http.post(f"/api/sessions/{sid}/claim", headers=auth)
    claim_ms = (time.perf_counter() - t0) * 1000
    c = http.get("/api/challenge", params={"session": sid}, headers=auth).json()
    telemetry = telemetry if telemetry is not None else sim_player(c["kind"], c["seed"])
    t0 = time.perf_counter()
    vr = http.post("/api/verify", headers=auth, json={"challenge_id": c["id"], "session_id": sid, "telemetry": telemetry})
    verify_ms = (time.perf_counter() - t0) * 1000
    pub = http.get(f"/api/sessions/{sid}")
    return dict(sid=sid, claim=(cr.status_code, cr.json()), claim_ms=claim_ms, verify=(vr.status_code, vr.json()),
                verify_ms=verify_ms, public=(pub.status_code, pub.json()), real=real_status(sid))


bot_id, bot = register("rt9 sure bot")
H = [run(register(f"rt9 human {i}")[1]) for i in range(N)]
T = [run(bot, [{"t": i * 16, "type": "frame", "data": {"bx": 0, "by": 0, "ux": 0, "uy": 0}} for i in range(50)])
     for _ in range(N)]
assert {h["real"] for h in H} == {"allowed"} and {t["real"] for t in T} == {"tarpit"}, (H[0]["real"], T[0]["real"])


def same(key):
    return {str(h[key]) for h in H} == {str(t[key]) for t in T}


def shape(x):
    return (x[0], sorted(x[1]) if isinstance(x[1], dict) else x[1])


check("verify response (status code + body)", not same("verify"), f"-> both {H[0]['verify']}")
check("public session status", not same("public"), f"-> both {H[0]['public']}")
check("claim response shape", {str(shape(h['claim'])) for h in H} != {str(shape(t['claim'])) for t in T},
      f"-> human {H[0]['claim'][1]['decision']}, sure bot {T[0]['claim'][1]['decision']} (decoy)")
for key in ("claim_ms", "verify_ms"):
    h, t = [x[key] for x in H], [x[key] for x in T]
    gap = abs(statistics.mean(h) - statistics.mean(t))
    spread = statistics.pstdev(h + t)
    check(f"{key} timing", gap > 2 * spread / N**0.5 + 15,
          f"-> allowed {statistics.mean(h):.0f}±{statistics.pstdev(h):.0f} ms, tarpit {statistics.mean(t):.0f}±{statistics.pstdev(t):.0f} ms")

# endpoints that are reachable without any key
j = judge_entry(bot_id)
check("GET /api/judge/devices (no auth) shows the bot its real status + trust",
      j is not None and any(s["status"] == "tarpit" for s in j["sessions"]),
      f"-> trust {j['trust']}, sessions: {[s['status'] for s in j['sessions']][:3]}…")
sid = T[-1]["sid"]
before = http.get("/demo-bank/balance").json()["balance"]
r = http.post("/demo-bank/transfer", json={"session_id": sid, "amount": 40}).json()
after = http.get("/demo-bank/balance").json()["balance"]
check("demo bank answer to the bot's browser", r.get("real") != "done" and "real" in r,
      f"-> shown {r['shown']}, real {r['real']!r}, balance {before} -> {after}")

# learn your own verdict from a tutorial game (no session, device token)
c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
v = http.post("/api/verify", headers=bot, json={"challenge_id": c["id"], "telemetry": []}).json()
check("tutorial game with the device token tells the bot its verdict", "verdict" in v, f"-> {v.get('verdict')} {v.get('human_score')}")

summary("Tarpit leaks")
