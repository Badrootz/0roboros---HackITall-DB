"""API shapes. Mirrored in frontend/src/lib/api.ts — change both together."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class Challenge(BaseModel):
    id: str
    kind: str  # which game / challenge type
    seed: int  # server-chosen randomness (perturbations, layout) so bots can't pre-compute
    expires_at: datetime


class TelemetryEvent(BaseModel):
    t: int = Field(ge=0, description="ms since challenge start")
    type: str  # 'pointer' | 'orientation' | 'motion' | 'key' | ...
    data: dict[str, float | int | str | bool] = {}


class VerifyRequest(BaseModel):
    challenge_id: str
    telemetry: list[TelemetryEvent] = Field(max_length=20_000)
    session_id: str | None = None  # from /play?session=… → result counts for the device + session


class Verdict(BaseModel):
    challenge_id: str
    human_score: float = Field(ge=0, le=1)
    verdict: Literal["human", "bot", "unsure"]
    signals: dict[str, float] = {}  # named features that drove the score — show these in the demo


# --- Devices, sessions, signals, judge (docs/API.md). Stubs return fixed data for now ---


class DeviceCreate(BaseModel):
    platform: str = "android"
    model: str = ""


class DeviceCreated(BaseModel):
    device_id: str
    device_token: str  # shown once; the app keeps it in SecureStore


class SessionCreate(BaseModel):
    site: str
    action: str
    amount: float | None = None


class SessionCreated(BaseModel):
    session_id: str
    qr_url: str  # oroboros://verify/{session_id}
    expires_at: datetime


SessionStatusName = Literal["pending", "claimed", "allowed", "denied", "tarpit"]


class SessionStatus(BaseModel):
    status: SessionStatusName
    # what the site may display (tarpit → "success")
    shown_as: Literal["pending", "success", "denied"]


Decision = Literal["allow", "challenge", "step_up", "tarpit"]


class ClaimResult(BaseModel):
    decision: Decision
    challenge_kind: Literal["tilt-ball", "sword"] | None = None


class LocationSummary(BaseModel):
    day: str  # YYYY-MM-DD
    samples: int
    places: int
    regularity: float = Field(ge=0, le=1)
    moving_minutes: int
    night_home: bool
    mocked_samples: int = 0


class BleContact(BaseModel):
    peer_id: str  # the other phone's rotating random id
    seen_at: datetime
    rssi: int


class BleContacts(BaseModel):
    contacts: list[BleContact] = Field(max_length=1000)


class RotatingId(BaseModel):
    rotating_id: str
    valid_from: datetime


class Onboarding(BaseModel):
    games_done: int  # capped at games_needed
    games_needed: int
    done: bool
    next_kind: Literal["tilt-ball", "sword"] | None = None  # null once done


class Ack(BaseModel):
    ok: bool = True


class TrustPart(BaseModel):
    value: float = Field(ge=0, le=1)
    reason: str


class JudgeSession(BaseModel):
    session_id: str
    site: str
    action: str
    status: SessionStatusName
    shown_as: Literal["pending", "success", "denied"]
    created_at: datetime


class JudgeDevice(BaseModel):
    device_id: str
    label: str
    trust: int = Field(ge=0, le=100)
    decision: Decision
    parts: dict[str, TrustPart]
    sessions: list[JudgeSession] = []
