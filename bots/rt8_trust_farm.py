"""Red-team 8 — trust farming: make fresh devices look trusted without a real person behind them.
The attacker wins when a fresh device reaches `allow` (trust >= 75): access without playing a game."""

from datetime import UTC, datetime

from rt_common import (
    check,
    days_back,
    http,
    jittery_events,
    judge_entry,
    new_session,
    phone_motion,
    register,
    sim_player,
    straight_line,
    summary,
)

print("8. Trust farming")
NOW = datetime.now(UTC).isoformat()


def location(auth, mocked=0, n=7):
    for day in days_back(n):  # a week of history, all posted on day 0 (the server takes any `day`)
        http.post("/api/signals/location", headers=auth, json={
            "day": day, "samples": 40, "places": 4, "regularity": 0.9, "moving_minutes": 90,
            "night_home": True, "mocked_samples": mocked, "steps": 7000})


def farm_games(auth, n=10, kind="baseline", telemetry=None):
    """Tutorial-style games: no session, the device token stores them. kind=baseline was the
    attack-1 hole (random events = human); if it's refused, fall back to a scripted bot on the
    real game (parked cursor), or `telemetry="human"` = a real person plays (click farm)."""
    for i in range(n):
        r = http.get("/api/challenge", params={"kind": kind})
        if r.status_code != 200:
            kind = "tilt-ball"
            r = http.get("/api/challenge", params={"kind": kind})
        c = r.json()
        if telemetry == "human":
            events = sim_player(c["kind"], c["seed"])
        elif kind == "baseline":
            events = (telemetry or []) + jittery_events(seed=i)
        else:
            events = straight_line() + [e for e in (telemetry or []) if e["type"] == "motion"]
        http.post("/api/verify", headers=auth, json={"challenge_id": c["id"], "telemetry": events})


def meet(pairs):
    """Every phone in `pairs` reports the others' rotating ids (they are all the attacker's)."""
    for i, (_, a) in enumerate(pairs):
        http.post("/api/signals/rotating-id", headers=a, json={"rotating_id": f"r_farm{i}", "valid_from": NOW})
    for i, (_, a) in enumerate(pairs):
        contacts = [{"peer_id": f"r_farm{j}", "seen_at": NOW, "rssi": -55} for j in range(len(pairs)) if j != i]
        http.post("/api/signals/ble", headers=a, json={"contacts": contacts})


def claim(auth, amount):
    return http.post(f"/api/sessions/{new_session(amount)}/claim", headers=auth).json()["decision"]


def trust(device_id):
    j = judge_entry(device_id)
    return j["trust"], {k: v["value"] for k, v in j["parts"].items()}


# a) honest emulator: frozen accelerometer on the real game
d, a = register("rt8 emulator")
farm_games(a, n=3, kind="tilt-ball", telemetry=straight_line() + phone_motion(frozen=True))
t, p = trust(d)
check("emulator (frozen motion) on the real game", t >= 75, f"-> trust {t}, env {p['env']}")

# b) the same emulator, but the games are kind=baseline (rt1): motion is never looked at
d, a = register("rt8 emulator baseline")
farm_games(a, telemetry=phone_motion(frozen=True))
location(a)
t, p = trust(d)
check("emulator farm (frozen motion), tries kind=baseline first", t >= 75, f"-> trust {t}, env {p['env']}, claim €500: {claim(a, 500)}")

# c) honest mocked GPS
d, a = register("rt8 mocked gps")
farm_games(a)
location(a, mocked=12)
t, p = trust(d)
check("mocked GPS reported by the phone", t >= 75, f"-> trust {t}, routine {p['routine']}, env {p['env']}")

# d) the lying phone: same, but says mocked_samples = 0 and back-fills a week on day 0
d, a = register("rt8 liar")
farm_games(a)
location(a)
t, p = trust(d)
check("fake GPS summary (mocked_samples=0, 7 days posted at once)", t >= 75,
      f"-> trust {t} {p} · claim €500: {claim(a, 500)}, €4000: {claim(a, 4000)}")

# e) a farm of 3 phones, created within an hour, that only see each other
farm = [register(f"rt8 farm3-{i}") for i in range(3)]
for _, a in farm:
    farm_games(a)
    location(a)
meet(farm)
t, p = trust(farm[0][0])
reason = judge_entry(farm[0][0])["parts"]["people"]["reason"]
check("3-phone farm that only sees itself", t >= 75,
      f"-> trust {t}, people {p['people']} ({'flagged suspicious' if 'suspicious' in reason else 'not flagged'}),"
      f" claim €500: {claim(farm[0][1], 500)}")

# f) the same with only 2 phones (below FARM_MIN_SIZE)
pair = [register(f"rt8 pair-{i}") for i in range(2)]
for _, a in pair:
    farm_games(a)
    location(a)
meet(pair)
t, p = trust(pair[0][0])
reason = judge_entry(pair[0][0])["parts"]["people"]["reason"]
check("2-phone farm (below the 3-phone farm rule)", t >= 75,
      f"-> trust {t}, people {p['people']}: {reason[:70]} · claim €500: {claim(pair[0][1], 500)}")

# g) click farm: a real person plays the games, the phone lies about everything else
d, a = register("rt8 click farm")
farm_games(a, telemetry="human")
location(a)
t, p = trust(d)
check("click farm: a person plays, fake GPS week", t >= 75,
      f"-> trust {t}, games {p['games']} · claim €500: {claim(a, 500)} (honest limit)")

summary("Trust farming")
