"""SQLite via SQLModel. One file: backend/data/oroboros.db (override with OROBOROS_DB).

Datetimes are timezone-aware UTC (SQLModel requires it); use `now()` and `utc()` below.
"""

import os
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path

from sqlalchemy import JSON, Column, UniqueConstraint, inspect, text
from sqlmodel import Field, Session, SQLModel, create_engine

DEFAULT_DB = Path(__file__).resolve().parents[1] / "data" / "oroboros.db"
DB_PATH = Path(os.environ.get("OROBOROS_DB", DEFAULT_DB))


def now() -> datetime:
    return datetime.now(UTC)


def utc(dt: datetime) -> datetime:
    """Any datetime → aware UTC (naive values are taken as UTC)."""
    return dt.replace(tzinfo=UTC) if dt.tzinfo is None else dt.astimezone(UTC)


class Device(SQLModel, table=True):
    __tablename__ = "devices"
    id: str = Field(primary_key=True)
    token_hash: str = Field(index=True, unique=True)  # sha256 of the bearer token; never the token
    # re-link after reinstall: HMAC of the app's hardware_id (already a hash on the phone); one per device
    hardware_hash: str | None = Field(default=None, index=True, unique=True)
    platform: str
    model: str
    created_at: datetime = Field(default_factory=now)


class VerifySession(SQLModel, table=True):
    __tablename__ = "sessions"
    id: str = Field(primary_key=True)
    site: str
    action: str
    amount: float | None = None
    status: str = "pending"  # pending → claimed → allowed | denied | tarpit
    device_id: str | None = Field(default=None, foreign_key="devices.id", index=True)
    decision: str | None = None
    challenge_kind: str | None = None
    created_at: datetime = Field(default_factory=now)
    expires_at: datetime
    decided_at: datetime | None = None  # when the status became final


class GameResult(SQLModel, table=True):
    __tablename__ = "game_results"
    id: int | None = Field(default=None, primary_key=True)
    device_id: str | None = Field(default=None, foreign_key="devices.id", index=True)
    session_id: str | None = Field(default=None, foreign_key="sessions.id")
    kind: str
    human_score: float
    verdict: str
    signals: dict = Field(default_factory=dict, sa_column=Column(JSON))
    created_at: datetime = Field(default_factory=now)


class LocationDay(SQLModel, table=True):
    __tablename__ = "location_days"
    __table_args__ = (UniqueConstraint("device_id", "day"),)
    id: int | None = Field(default=None, primary_key=True)
    device_id: str = Field(foreign_key="devices.id", index=True)
    day: str
    samples: int
    places: int
    regularity: float
    moving_minutes: int
    night_home: bool
    mocked_samples: int = 0
    steps: int | None = None  # pedometer daily total; None = phone didn't measure
    created_at: datetime = Field(default_factory=now)


class BleContactRow(SQLModel, table=True):
    __tablename__ = "ble_contacts"
    id: int | None = Field(default=None, primary_key=True)
    device_id: str = Field(foreign_key="devices.id", index=True)
    peer_id: str = Field(index=True)
    seen_at: datetime
    rssi: int
    created_at: datetime = Field(default_factory=now)


class RotatingIdRow(SQLModel, table=True):
    __tablename__ = "rotating_ids"
    id: int | None = Field(default=None, primary_key=True)
    device_id: str = Field(foreign_key="devices.id", index=True)
    rotating_id: str = Field(index=True)
    valid_from: datetime
    created_at: datetime = Field(default_factory=now)


DB_PATH.parent.mkdir(parents=True, exist_ok=True)
engine = create_engine(f"sqlite:///{DB_PATH}", connect_args={"check_same_thread": False})


def init_db() -> None:
    SQLModel.metadata.create_all(engine)
    _add_missing_columns()


def _add_missing_columns(eng=None) -> None:
    """create_all doesn't alter existing tables: add columns introduced after a DB was created.
    Keeps existing rows (the DB on the shared-URL Mac has real phone data — never wipe it)."""
    eng = eng or engine
    added = {
        "sessions": {"decided_at": "DATETIME"},
        "location_days": {"steps": "INTEGER"},
        "devices": {"hardware_hash": "VARCHAR"},
    }
    insp = inspect(eng)
    with eng.begin() as conn:
        for table, cols in added.items():
            have = {c["name"] for c in insp.get_columns(table)}
            for name, sql_type in cols.items():
                if name not in have:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {name} {sql_type}"))
        # SQLite can't ADD COLUMN ... UNIQUE: add the unique index separately (same name create_all uses)
        conn.execute(
            text(
                "CREATE UNIQUE INDEX IF NOT EXISTS ix_devices_hardware_hash ON devices (hardware_hash)"
            )
        )


def get_db() -> Iterator[Session]:
    with Session(engine) as s:
        yield s
