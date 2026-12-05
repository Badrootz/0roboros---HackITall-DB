"""Lumen Bank's *server* (fictional demo bank): a transfer goes through only if siteverify says so.

This is what a real site would do: never trust what the browser saw, ask 0roboros server-to-server.
Balance is in memory (restart = reset). `real` is only for the demo panel, a real bank wouldn't
send it to the browser.
"""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlmodel import Session

from ..db import get_db
from ..sites import site_for_secret, site_keys
from .siteverify import site_verify

router = APIRouter(prefix="/demo-bank", tags=["demo-bank"])

SITE = "lumen-bank"
START_BALANCE = 12_500.0
_state = {"balance": START_BALANCE}
_used_sessions: set[str] = set()


class TransferRequest(BaseModel):
    session_id: str
    amount: float = Field(gt=0)


class TransferResult(BaseModel):
    shown: str  # what the bank page shows the customer: "success" | "denied"
    real: str  # demo panel only: "done" | "blocked_for_review" | "denied"
    balance: float


class Balance(BaseModel):
    balance: float


def reset() -> None:
    _state["balance"] = START_BALANCE
    _used_sessions.clear()


@router.get("/balance", response_model=Balance)
def balance() -> Balance:
    return Balance(balance=_state["balance"])


@router.post("/transfer", response_model=TransferResult)
def transfer(req: TransferRequest, db: Session = Depends(get_db)) -> TransferResult:
    # what a real bank does with its secret key, server-side (same code path as /api/siteverify)
    site = site_for_secret(site_keys().get(SITE, ""))
    if site != SITE:
        raise HTTPException(500, "lumen-bank has no site key (OROBOROS_SITE_KEYS)")
    result = site_verify(db, site, req.session_id)
    if result.status == "pending":
        raise HTTPException(409, "verification not finished yet")
    if result.amount is not None and abs(result.amount - req.amount) > 0.005:
        raise HTTPException(400, "amount differs from the verified one")
    if req.session_id in _used_sessions:
        raise HTTPException(409, "this verification was already used")
    _used_sessions.add(req.session_id)

    if result.status == "allowed":
        if req.amount > _state["balance"]:
            raise HTTPException(400, "insufficient funds")
        _state["balance"] -= req.amount
        return TransferResult(shown="success", real="done", balance=_state["balance"])
    if result.status == "tarpit":  # the bot sees a normal success; nothing moves
        return TransferResult(shown="success", real="blocked_for_review", balance=_state["balance"])
    return TransferResult(shown="denied", real="denied", balance=_state["balance"])
