"""STUB: accepts device signal summaries (validated), stores nothing yet."""

from fastapi import APIRouter

from ..models import Ack, BleContacts, LocationSummary, RotatingId

router = APIRouter(prefix="/api/signals", tags=["signals"])


@router.post("/location", response_model=Ack)
def location(req: LocationSummary) -> Ack:
    return Ack()


@router.post("/ble", response_model=Ack)
def ble(req: BleContacts) -> Ack:
    return Ack()


@router.post("/rotating-id", response_model=Ack)
def rotating_id(req: RotatingId) -> Ack:
    return Ack()
