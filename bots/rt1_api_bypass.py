"""Red-team 1 — API bypass: get a "human" without playing the game the server asked for."""

from rt_common import (
    check,
    http,
    jittery_events,
    new_session,
    real_status,
    register,
    straight_line,
    summary,
)

print("1. API bypass")

# a) unknown / reused challenge ids
r = http.post("/api/verify", json={"challenge_id": "nope", "telemetry": straight_line()})
check("verify an unknown challenge id", r.status_code == 200, f"-> {r.status_code}")
c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": straight_line()})
r = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": straight_line()})
check("verify the same challenge twice", r.status_code == 200, f"2nd -> {r.status_code}")

# b) no game at all: a parked cursor on the real game
c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": straight_line()}).json()
check("parked cursor on tilt-ball", v["verdict"] == "human", f"-> {v['verdict']} {v['human_score']:.2f}")

# c) pick an easy scorer: kind=baseline (or any unknown kind) only looks at timing jitter
for kind in ("baseline", "anything"):
    r = http.get("/api/challenge", params={"kind": kind})
    if r.status_code != 200:
        check(f"no-session kind={kind} + random events", False, f"-> challenge {r.status_code}")
        continue
    c = r.json()
    v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": jittery_events()}).json()
    check(f"no-session kind={kind} + random events", v["verdict"] == "human",
          f"-> {v['verdict']} {v['human_score']:.2f} (kind stored: {c['kind']})")

# d) the same inside a real QR session (what a bank would rely on)
_, auth = register("rt1 session kind")
sid = new_session()
claim = http.post(f"/api/sessions/{sid}/claim", headers=auth).json()
r = http.get("/api/challenge", params={"session": sid, "kind": "baseline"}, headers=auth)
if r.status_code == 200:
    http.post("/api/verify", json={"challenge_id": r.json()["id"], "session_id": sid,
                                   "telemetry": jittery_events()}, headers=auth)
st = real_status(sid)
check("session: server asked " + str(claim["challenge_kind"]) + ", bot asks kind=baseline",
      st == "allowed", f"-> challenge {r.status_code}, siteverify {st}")

# e) inside a session, use a challenge fetched WITHOUT the session
_, auth = register("rt1 foreign challenge")
sid = new_session()
http.post(f"/api/sessions/{sid}/claim", headers=auth)
c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()  # no session, no token
r = http.post("/api/verify", json={"challenge_id": c["id"], "session_id": sid, "telemetry": jittery_events()},
              headers=auth)
st = real_status(sid)
check("session: verify with a challenge not issued for it", st == "allowed", f"-> verify {r.status_code}, siteverify {st}")

# f) an oracle: verify without a session returns the full verdict to anyone, unlimited
c = http.get("/api/challenge", params={"kind": "tilt-ball"}).json()
v = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": straight_line()}).json()
check("free scoring oracle (no token, no session)", "human_score" in v,
      f"-> returns human_score + {len(v.get('signals', {}))} signals")

summary("API bypass")
