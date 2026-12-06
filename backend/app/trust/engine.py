"""Trust engine: a hidden 0–100 score per device, built from how it lives over time.

trust_for(db, device) -> (score, {part: (value 0..1, reason)})

Parts and weights:
  games 0.35 · routine 0.20 · people 0.15 (social, reciprocal BLE contacts) · device 0.10 ·
  consistency 0.10 · env 0.10
Penalties (×0.3 each): a *sure* bot verdict in the last 7 days, mocked GPS samples, game env flags.

Friendly by design (the user never sees any of this):
- onboarding: the first 3 games are a tutorial; an "unsure" there doesn't count against you.
- people: new accounts get 14 days to meet people (weight ramps in); no contacts at all = 0.3
  (being alone is not being a bot); only made-up (one-sided) contacts = 0.
- a bot verdict is "sure" only with extra evidence (see sure_bot); only sure bots get tarpitted.

The score is never shown to users or sites — only decide.py and /api/judge use it.
"""

from datetime import date, datetime, timedelta

from sqlmodel import Session, col, func, select

from ..db import (
    BleContactRow,
    Device,
    GameResult,
    LocationDay,
    RotatingIdRow,
    VerifySession,
    now,
    utc,
)

WEIGHTS = {
    "games": 0.35,
    "routine": 0.20,
    "people": 0.15,  # the "social" part; key kept as `people` (the /judge page already labels it)
    "device": 0.10,
    "consistency": 0.10,
    "env": 0.10,
}
PENALTY = 0.3
WINDOW = timedelta(days=7)
RECENT_GAMES = 10
RECENCY_DECAY = 0.8  # newest game weight 1, then 0.8, 0.64, …
ONBOARDING_GAMES = 3  # tutorial: rune, zone, light (trust/decide.py)
SURE_BOT_SCORE = 0.2  # simulated humans never score below ~0.66; bots 0.10–0.24
RECIPROCAL_WINDOW = timedelta(minutes=30)
TRUSTED_PEERS_FOR_FULL = 2  # sum of peer trust (0..1 each) that gives people = 1.0
GRACE_DAYS = 14  # new accounts: the people part ramps in over this many days
NO_CONTACTS_VALUE = 0.3
CLUSTER_SPAN = timedelta(hours=1)
FARM_MIN_SIZE = 3  # two friends who installed together and met are not a farm
STALE_GAMES_FACTOR = 0.5  # last game older than 7 days
STEPS_FOR_FULL = 5000  # routine: daily steps that count as fully "walks around like a human"
STEPS_SHARE = 0.2  # routine = 0.8 × location routine + 0.2 × steps (only when steps were measured)

Part = tuple[float, str]


def trust_for(db: Session, device: Device, with_social: bool = True) -> tuple[int, dict[str, Part]]:
    parts: dict[str, Part] = {
        "games": _games(db, device),
        "routine": _routine(db, device),
        "device": _device(db, device),
        "consistency": (0.5, "not enough data yet (neutral)"),
        "env": _env(db, device),
    }
    weights = {k: WEIGHTS[k] for k in parts}
    if with_social:
        value, reason, kind = _people(db, device)
        parts["people"] = (value, reason)
        full = WEIGHTS["people"]
        ramp = min(_age_days(device) / GRACE_DAYS, 1.0)
        if kind == "none":
            weights["people"] = full * ramp  # nobody met yet: don't punish a new account
            if ramp < 1:
                parts["people"] = (value, f"{reason} · new account, counts {ramp:.0%} for now")
        elif kind == "real" and ramp < 1:
            # real contacts only ever help: take whichever weight scores higher
            weights["people"] = max(
                (full, full * ramp), key=lambda w: _weighted(parts, weights | {"people": w})
            )
        else:
            weights["people"] = full  # made-up contacts are never graced

    raw = _weighted(parts, weights)
    penalties = _penalties(db, device)
    for _ in penalties:
        raw *= PENALTY
    score = round(max(0.0, min(1.0, raw)) * 100)
    if penalties:
        v, reason = parts["env"]
        parts["env"] = (v, f"{reason} · penalties ×{PENALTY}: {', '.join(penalties)}")
    # fixed order for the dashboard
    return score, {k: parts[k] for k in WEIGHTS if k in parts}


def _weighted(parts: dict[str, Part], weights: dict[str, float]) -> float:
    total = sum(weights.values())
    return sum(weights[k] * parts[k][0] for k in weights) / total if total else 0.0


# ---- games, onboarding, bot evidence ----------------------------------------------------------


def games_played(db: Session, device: Device) -> int:
    return db.exec(select(func.count()).where(GameResult.device_id == device.id)).one()


def last_game(db: Session, device: Device) -> GameResult | None:
    return db.exec(
        select(GameResult)
        .where(GameResult.device_id == device.id)
        .order_by(col(GameResult.created_at).desc(), col(GameResult.id).desc())
    ).first()


def sure_bot(db: Session, device: Device, game: GameResult) -> str | None:
    """Why this bot verdict is certain enough to tarpit, or None (then: play again, no tarpit).

    One bot verdict alone can be a clumsy human. We also want: a very low score, emulator/webdriver
    flags, mocked GPS, or a second bot verdict in a row."""
    if game.verdict != "bot":
        return None
    if game.human_score <= SURE_BOT_SCORE:
        return f"score {game.human_score:.2f} ≤ {SURE_BOT_SCORE}"
    if (game.signals or {}).get("env_flags", 0) > 0:
        return "env flags"
    if _mocked_days(db, device):
        return "mocked GPS"
    before = db.exec(
        select(GameResult.verdict)
        .where(
            GameResult.device_id == device.id,
            col(GameResult.id) != game.id,
            GameResult.created_at <= game.created_at,
        )
        .order_by(col(GameResult.created_at).desc(), col(GameResult.id).desc())
    ).first()
    if before == "bot":
        return "two bot verdicts in a row"
    return None


def _games(db: Session, device: Device) -> Part:
    recent = db.exec(
        select(GameResult)
        .where(GameResult.device_id == device.id)
        .order_by(col(GameResult.created_at).desc(), col(GameResult.id).desc())
        .limit(RECENT_GAMES)
    ).all()
    if not recent:
        return 0.0, "no games yet"
    tutorial = set(
        db.exec(
            select(GameResult.id)
            .where(GameResult.device_id == device.id)
            .order_by(col(GameResult.created_at), col(GameResult.id))
            .limit(ONBOARDING_GAMES)
        ).all()
    )
    # still learning the game: an "unsure" in the tutorial doesn't count against you
    counted = [g for g in recent if not (g.id in tutorial and g.verdict == "unsure")]
    total = games_played(db, device)
    head = f"{total} game{'s' * (total != 1)}, last verdict: {recent[0].verdict}"
    if not counted:
        return 0.0, f"{head} (tutorial, not counted yet)"
    weights = [RECENCY_DECAY**i for i in range(len(counted))]
    value = sum(w * g.human_score for w, g in zip(weights, counted, strict=True)) / sum(weights)
    skipped = len(recent) - len(counted)
    note = f", {skipped} tutorial 'unsure' not counted" if skipped else ""
    idle = now() - utc(recent[0].created_at)
    if idle > WINDOW:  # trust fades if you stop showing up
        value *= STALE_GAMES_FACTOR
        note += f", last game {idle.days} days ago (halved)"
    return value, f"{head}, recent avg {value:.2f}{note}"


# ---- routine, device, env ---------------------------------------------------------------------


def _days_back(n: int) -> list[str]:
    today: date = now().date()
    return [(today - timedelta(days=i)).isoformat() for i in range(n)]


def _routine(db: Session, device: Device) -> Part:
    days = db.exec(
        select(LocationDay).where(
            LocationDay.device_id == device.id, col(LocationDay.day).in_(_days_back(7))
        )
    ).all()
    if not days:
        return 0.0, "no location summaries in the last 7 days"
    coverage = len(days) / 7
    regularity = sum(d.regularity for d in days) / len(days)
    nights = sum(d.night_home for d in days)
    value = 0.4 * coverage + 0.4 * regularity + 0.2 * nights / len(days)
    reason = (
        f"{len(days)}/7 days with data, regularity {regularity:.2f}, "
        f"home at night {nights}/{len(days)}"
    )
    # Pedometer steps (newer app builds only): days without steps change nothing — no penalty.
    stepped = [d.steps for d in days if d.steps is not None]
    if stepped:
        steps_part = sum(min(s / STEPS_FOR_FULL, 1.0) for s in stepped) / len(stepped)
        value = (1 - STEPS_SHARE) * value + STEPS_SHARE * steps_part
        reason += f", ~{round(sum(stepped) / len(stepped), -2):.0f} steps/day"
    return value, reason


def _age_days(device: Device) -> float:
    return (now() - utc(device.created_at)).total_seconds() / 86400


def _device(db: Session, device: Device) -> Part:
    age_days = int(_age_days(device))
    ok = db.exec(
        select(func.count()).where(
            VerifySession.device_id == device.id, VerifySession.status == "allowed"
        )
    ).one()
    value = 0.6 * min(age_days / 7, 1.0) + 0.4 * min(ok / 5, 1.0)
    return value, f"known for {age_days} day{'s' * (age_days != 1)}, {ok} successful verifications"


def _env(db: Session, device: Device) -> Part:
    flagged = _flagged_games(db, device)
    mocked = _mocked_days(db, device)
    if not flagged and not mocked:
        return 1.0, "clean: no emulator/webdriver flags, no mocked GPS"
    bits = []
    if flagged:
        bits.append(f"{flagged} game(s) with env flags")
    if mocked:
        bits.append(f"{mocked} day(s) with mocked GPS")
    return 0.0, "; ".join(bits)


# ---- people (social) --------------------------------------------------------------------------


def _people(db: Session, device: Device) -> tuple[float, str, str]:
    """Reciprocal in-person contacts in the last 7 days, each worth the peer's own trust
    (computed without its social part — one level, no recursion).

    Returns (value, reason, kind) with kind: "none" (met nobody), "fake" (only contacts nobody
    confirms), "real" (at least one reciprocal contact)."""
    since = now() - WINDOW
    contacts = db.exec(
        select(BleContactRow).where(
            BleContactRow.device_id == device.id, BleContactRow.seen_at >= since
        )
    ).all()
    if not contacts:
        return NO_CONTACTS_VALUE, "no phones met nearby in the last 7 days (neutral)", "none"

    my_ids = set(
        db.exec(select(RotatingIdRow.rotating_id).where(RotatingIdRow.device_id == device.id)).all()
    )
    peers: dict[str, Device] = {}
    one_sided = 0
    for c in contacts:
        peer_id = _owner_of(db, c.peer_id)
        if peer_id is None or peer_id == device.id:
            one_sided += 1
            continue
        if peer_id in peers:
            continue
        if _saw_me_back(db, peer_id, my_ids, utc(c.seen_at)):
            peers[peer_id] = db.get(Device, peer_id)
        else:
            one_sided += 1
    ignored = f"{one_sided} one-sided contact(s) ignored" if one_sided else ""
    if not peers:
        return 0.0, "only contacts nobody confirms" + (f" ({ignored})" if ignored else ""), "fake"

    peer_trust = {pid: trust_for(db, d, with_social=False)[0] for pid, d in peers.items()}
    value = min(1.0, sum(t / 100 for t in peer_trust.values()) / TRUSTED_PEERS_FOR_FULL)
    avg = sum(peer_trust.values()) / len(peer_trust)
    reason = (
        f"met {len(peers)} people in person (both phones saw each other), avg peer trust {avg:.0f}"
    )
    if ignored:
        reason += f"; {ignored}"
    if _looks_like_a_farm(db, device, list(peers.values())):
        value *= PENALTY
        reason += "; suspicious: all created within one hour and only ever seen by each other"
    return value, reason, "real"


def met_in_person(db: Session, device: Device, since: datetime) -> set[str]:
    """Different devices met since `since`, counted like `_people`: rotating ids resolved to
    devices, both phones saw each other (±30 min), each device once. For GET /devices/me/people."""
    contacts = db.exec(
        select(BleContactRow).where(
            BleContactRow.device_id == device.id, BleContactRow.seen_at >= since
        )
    ).all()
    my_ids = set(
        db.exec(select(RotatingIdRow.rotating_id).where(RotatingIdRow.device_id == device.id)).all()
    )
    met: set[str] = set()
    for c in contacts:
        peer_id = _owner_of(db, c.peer_id)
        if peer_id is None or peer_id == device.id or peer_id in met:
            continue
        if _saw_me_back(db, peer_id, my_ids, utc(c.seen_at)):
            met.add(peer_id)
    return met


def _owner_of(db: Session, rotating_id: str) -> str | None:
    return db.exec(
        select(RotatingIdRow.device_id)
        .where(RotatingIdRow.rotating_id == rotating_id)
        .order_by(col(RotatingIdRow.valid_from).desc())
    ).first()


def _saw_me_back(db: Session, peer_id: str, my_ids: set[str], at: datetime) -> bool:
    if not my_ids:
        return False
    hit = db.exec(
        select(BleContactRow.id).where(
            BleContactRow.device_id == peer_id,
            col(BleContactRow.peer_id).in_(my_ids),
            BleContactRow.seen_at >= at - RECIPROCAL_WINDOW,
            BleContactRow.seen_at <= at + RECIPROCAL_WINDOW,
        )
    ).first()
    return hit is not None


def _contacted_devices(db: Session, device_id: str) -> set[str]:
    ids = db.exec(select(BleContactRow.peer_id).where(BleContactRow.device_id == device_id)).all()
    return {o for o in (_owner_of(db, r) for r in set(ids)) if o is not None}


def _looks_like_a_farm(db: Session, device: Device, peers: list[Device]) -> bool:
    group = [device, *peers]
    if len(group) < FARM_MIN_SIZE:
        return False
    created = [utc(d.created_at) for d in group]
    if max(created) - min(created) > CLUSTER_SPAN:
        return False
    ids = {d.id for d in group}
    return all(_contacted_devices(db, d.id) <= ids for d in group)


# ---- penalties --------------------------------------------------------------------------------


def _flagged_games(db: Session, device: Device) -> int:
    games = db.exec(select(GameResult.signals).where(GameResult.device_id == device.id)).all()
    return sum(1 for s in games if (s or {}).get("env_flags", 0) > 0)


def _mocked_days(db: Session, device: Device) -> int:
    return db.exec(
        select(func.count()).where(
            LocationDay.device_id == device.id, LocationDay.mocked_samples > 0
        )
    ).one()


def recent_sure_bot(db: Session, device: Device) -> bool:
    """Caught as a sure bot in the last 7 days. Sticky on purpose: playing the decoy game well
    afterwards doesn't get a bot out of the tarpit."""
    recent_bots = db.exec(
        select(GameResult).where(
            GameResult.device_id == device.id,
            GameResult.verdict == "bot",
            GameResult.created_at >= now() - WINDOW,
        )
    ).all()
    return any(sure_bot(db, device, g) for g in recent_bots)


def _penalties(db: Session, device: Device) -> list[str]:
    out = []
    if recent_sure_bot(db, device):
        out.append("sure bot verdict in last 7 days")
    if _mocked_days(db, device):
        out.append("mocked GPS")
    if _flagged_games(db, device):
        out.append("env flags")
    return out
