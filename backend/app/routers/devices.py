"""STUB: fixed responses so web + app can integrate. Real registration comes with the DB."""

from fastapi import APIRouter

from ..models import DeviceCreate, DeviceCreated

router = APIRouter(prefix="/api", tags=["devices"])


@router.post("/devices", response_model=DeviceCreated)
def register_device(req: DeviceCreate) -> DeviceCreated:
    return DeviceCreated(device_id="d_demo", device_token="stub-token-d_demo")
