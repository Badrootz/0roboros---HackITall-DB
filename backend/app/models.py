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
    # optional: sha256(ANDROID_ID + app salt), hex, computed on the phone. Same phone -> same device_id
    hardware_id: str | None = Field(default=None, min_length=16, max_length=128)


class DeviceCreated(BaseModel):
    device_id: str
    device_token: str  # shown once; the app keeps it in SecureStore
    relinked: bool = False  # true = known hardware_id: same device + history, new token, old token dead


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
    """Public (the browser polls it, a bot can too): only what may be displayed. Tarpit → "success".
    The real status is only in /api/siteverify (site's server) and /api/judge."""

    shown_as: Literal["pending", "success", "denied"]


Decision = Literal["allow", "challenge", "step_up", "tarpit"]


class ClaimResult(BaseModel):
    decision: Literal["allow", "challenge", "step_up"]  # never "tarpit" (a sure bot gets a decoy)
    challenge_kind: Literal["tilt-ball", "sword", "rune", "light", "zone"] | None = None


class LocationSummary(BaseModel):
    day: str  # YYYY-MM-DD
    samples: int
    places: int
    regularity: float = Field(ge=0, le=1)
    moving_minutes: int
    night_home: bool
    mocked_samples: int = 0
    steps: int | None = Field(default=None, ge=0)  # pedometer daily total; None = not measured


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
    next_kind: Literal["tilt-ball", "sword", "rune", "light", "zone"] | None = None  # null once done; tutorial: rune, zone, light


class PeopleMet(BaseModel):
    """GET /api/devices/me/people — different devices met in person (reciprocal, like the trust engine).
    Counts only, never the score or who."""

    met_24h: int
    met_7d: int


class SiteVerifyRequest(BaseModel):
    session_id: str


class SiteVerifyResult(BaseModel):
    status: Literal["allowed", "denied", "tarpit", "pending"]  # pending = not decided yet
    decided_at: datetime | None = None
    action: str
    amount: float | None = None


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
