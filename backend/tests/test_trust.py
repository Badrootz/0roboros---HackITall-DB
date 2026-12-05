"""Trust engine: bands, the demo seed, and the reciprocal-contact rule."""

import secrets
from datetime import timedelta

import pytest
from sqlmodel import Session

from app.auth import hash_token
from app.db import BleContactRow, Device, RotatingIdRow, engine, init_db, now
from app.trust.decide import band, decide
from app.trust.engine import NO_CONTACTS_VALUE, TRUSTED_PEERS_FOR_FULL, trust_for
from scripts.seed_demo import seed

init_db()


@pytest.mark.parametrize(
    ("score", "expected"),
    [
        (100, "allow"),
        (75, "allow"),
        (74, "challenge"),
        (40, "challenge"),
        (39, "step_up"),
        (20, "step_up"),
        (19, "tarpit"),
        (0, "tarpit"),
    ],
)
def test_bands(score, expected):
    assert band(score) == expected


def test_demo_seed_covers_allow_challenge_tarpit():
    with Session(engine) as db:
        ids = seed(db)
        result = {
            name: (trust_for(db, db.get(Device, i))[0], decide(db, db.get(Device, i))[0])
            for name, i in ids.items()
        }
    for human in ("Ana", "Mihai", "Ioana"):
        assert result[human][0] >= 75 and result[human][1] == "allow", result
    assert result["Emulator bot"][0] < 20 and result["Emulator bot"][1] == "tarpit"
    assert result["New phone"][1] == "challenge"  # never played: gets a chance, not a tarpit


def test_seed_can_give_ana_to_an_existing_phone():
    with Session(engine) as db:
        phone = _device(db, age=timedelta(0))
        db.commit()
        seed(db, demo_device=phone.id)
        trust, parts = trust_for(db, db.get(Device, phone.id))
        assert trust >= 75 and decide(db, db.get(Device, phone.id))[0] == "allow"
        assert "met 2 people" in parts["people"][1]


# ---- reciprocal contacts ----------------------------------------------------------------------


def _device(db: Session, age=timedelta(days=30)) -> Device:
    d = Device(
        id="d_t_" + secrets.token_hex(4),
        token_hash=hash_token(secrets.token_hex()),
        platform="android",
        model="test",
        created_at=now() - age,
    )
    db.add(d)
    return d


def _rid(db: Session, device: Device) -> str:
    rid = "r_" + secrets.token_hex(6)
    db.add(
        RotatingIdRow(device_id=device.id, rotating_id=rid, valid_from=now() - timedelta(days=1))
    )
    return rid


def _saw(db: Session, who: Device, rid: str, minutes_ago: float) -> None:
    db.add(
        BleContactRow(
            device_id=who.id, peer_id=rid, seen_at=now() - timedelta(minutes=minutes_ago), rssi=-60
        )
    )


def people(db: Session, d: Device) -> tuple[float, str]:
    db.commit()
    return trust_for(db, d)[1]["people"]


def test_one_sided_contact_does_not_count():
    with Session(engine) as db:
        me, other = _device(db), _device(db)
        rid_me, rid_other = _rid(db, me), _rid(db, other)
        _saw(db, me, rid_other, minutes_ago=60)  # I claim I saw them; they never saw me
        value, reason = people(db, me)
        assert value == 0 and "1 one-sided" in reason

        _saw(db, other, rid_me, minutes_ago=60 + 45)  # they saw me, but 45 min apart → still not
        assert people(db, me)[0] == 0

        _saw(db, other, rid_me, minutes_ago=60 - 5)  # 5 min apart → reciprocal
        value, reason = people(db, me)
        assert value > 0 and "met 1 people" in reason


def test_unknown_rotating_id_does_not_count():
    with Session(engine) as db:
        me = _device(db)
        _rid(db, me)
        _saw(db, me, "r_nobody_registered_this", minutes_ago=10)
        assert people(db, me)[0] == 0


def test_contacts_older_than_a_week_do_not_count():
    with Session(engine) as db:
        me, other = _device(db), _device(db)
        rid_me, rid_other = _rid(db, me), _rid(db, other)
        _saw(db, me, rid_other, minutes_ago=8 * 24 * 60)
        _saw(db, other, rid_me, minutes_ago=8 * 24 * 60)
        value, reason = people(db, me)
        assert value == NO_CONTACTS_VALUE and "no phones met" in reason  # old = like meeting nobody


def test_phone_farm_created_together_and_only_seeing_each_other_is_suspicious():
    with Session(engine) as db:
        farm = [_device(db, age=timedelta(minutes=30 + i)) for i in range(3)]
        rids = [_rid(db, d) for d in farm]
        for a in range(3):
            for b in range(3):
                if a != b:
                    _saw(db, farm[a], rids[b], minutes_ago=10 + a)
        value, reason = people(db, farm[0])
        assert "suspicious" in reason

        # the same pattern between phones with different ages is just friends
        friends = [_device(db, age=timedelta(days=10 * (i + 1))) for i in range(3)]
        rids = [_rid(db, d) for d in friends]
        for a in range(3):
            for b in range(3):
                if a != b:
                    _saw(db, friends[a], rids[b], minutes_ago=10 + a)
        friend_value, friend_reason = people(db, friends[0])
        assert "suspicious" not in friend_reason and friend_value > value


def test_two_friends_who_installed_together_are_not_a_farm():
    with Session(engine) as db:
        pair = [_device(db, age=timedelta(minutes=30 + 5 * i)) for i in range(2)]  # same hour
        rids = [_rid(db, d) for d in pair]
        _saw(db, pair[0], rids[1], minutes_ago=10)  # reciprocal, only with each other
        _saw(db, pair[1], rids[0], minutes_ago=12)
        value, reason = people(db, pair[0])
        assert "suspicious" not in reason and "met 1 people" in reason
        peer_trust = trust_for(db, pair[1], with_social=False)[0]
        assert value == pytest.approx(min(1.0, peer_trust / 100 / TRUSTED_PEERS_FOR_FULL))  # no x0.3
