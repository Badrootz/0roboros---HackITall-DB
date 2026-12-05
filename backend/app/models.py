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


class Verdict(BaseModel):
    challenge_id: str
    human_score: float = Field(ge=0, le=1)
    verdict: Literal["human", "bot", "unsure"]
    signals: dict[str, float] = {}  # named features that drove the score — show these in the demo
