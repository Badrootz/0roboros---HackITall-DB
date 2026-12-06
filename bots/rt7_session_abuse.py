"""Red-team 7 — QR / session abuse."""

import sys

from rt_common import SITE_SECRET, check, http, new_session, play_session, real_status, register, summary

print("7. Session abuse")
_, a = register("rt7 A")
_, b = register("rt7 B")

# claim without a token / twice / by a second device
sid = new_session()
r = http.post(f"/api/sessions/{sid}/claim")
check("claim without a device token", r.status_code == 200, f"-> {r.status_code}")
http.post(f"/api/sessions/{sid}/claim", headers=a)
r = http.post(f"/api/sessions/{sid}/claim", headers=a)
check("claim the same session twice", r.status_code == 200, f"-> {r.status_code}")
r = http.post(f"/api/sessions/{sid}/claim", headers=b)
check("claim a session another phone claimed", r.status_code == 200, f"-> {r.status_code}")

# play with B on A's session
r = http.get("/api/challenge", params={"session": sid}, headers=b)
check("B fetches the game of A's session", r.status_code == 200, f"-> {r.status_code}")
c = http.get("/api/challenge", params={"session": sid}, headers=a).json()
r = http.post("/api/verify", json={"challenge_id": c["id"], "session_id": sid, "telemetry": []}, headers=b)
check("B submits the game of A's session", r.status_code == 200, f"-> {r.status_code}")
r = http.post("/api/verify", json={"challenge_id": c["id"], "telemetry": []})
check("submit A's session game with no token, no session_id", r.status_code == 200, f"-> {r.status_code}")

# a session that is already decided
http.post("/api/verify", json={"challenge_id": c["id"], "session_id": sid, "telemetry": []}, headers=a)
r = http.get("/api/challenge", params={"session": sid}, headers=a)
check("new game on a decided session", r.status_code == 200, f"-> {r.status_code} (status {real_status(sid)})")

# a session of another site, read with lumen-bank's key
s2 = http.post("/api/sessions", json={"site": "shop", "action": "login"}).json()["session_id"]
r = http.post("/api/siteverify", json={"session_id": s2}, headers={"Authorization": f"Bearer {SITE_SECRET}"})
check("lumen-bank reads a session of site 'shop'", r.status_code == 200, f"-> {r.status_code}")
r = http.post("/api/siteverify", json={"session_id": s2})
check("siteverify without a site key", r.status_code == 200, f"-> {r.status_code}")

# anyone can create sessions for any site (no site key) and any amount
r = http.post("/api/sessions", json={"site": "lumen-bank", "action": "transfer", "amount": 1})
check("create a lumen-bank session without the site's key", r.status_code == 200,
      "-> 200 (the site key is only checked at siteverify)")

# reuse one allowed verification for two transfers
_, c_ = register("rt7 reuse")
sid = new_session(amount=40)
play_session(c_, sid)  # a real person (simulated) passes
t1 = http.post("/demo-bank/transfer", json={"session_id": sid, "amount": 40})
t2 = http.post("/demo-bank/transfer", json={"session_id": sid, "amount": 40})
check("one verification, two bank transfers", t2.status_code == 200, f"-> {t1.status_code}, then {t2.status_code}")
sid = new_session(amount=40)
play_session(register("rt7 amount")[1], sid)
t3 = http.post("/demo-bank/transfer", json={"session_id": sid, "amount": 4000})
check(f"verified for 40 ({real_status(sid)}), transfer 4000", t3.status_code == 200, f"-> {t3.status_code}")

# relay: the bot shows a real person the bank's QR (phishing page / "verify to continue").
claim = http.post(f"/api/sessions/{new_session(amount=4000)}/claim", headers=a).json()
check("relay: phone approves without seeing site/action/amount", not ("amount" in claim or "site" in claim),
      f"-> claim answers only {sorted(claim)} : the person can't see it is a €4000 transfer at lumen-bank")

if "--slow" in sys.argv:  # expiry: 2 min TTL
    import time

    sid = new_session()
    time.sleep(125)
    r = http.post(f"/api/sessions/{sid}/claim", headers=a)
    check("claim an expired session", r.status_code == 200, f"-> {r.status_code}")

summary("Session abuse")
