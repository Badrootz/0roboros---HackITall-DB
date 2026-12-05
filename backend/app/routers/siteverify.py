"""Server-to-server check, like reCAPTCHA siteverify: the SITE's backend asks what really happened.

The browser/bot only ever sees `shown_as`; the site's server learns the real status here.
The trust score is not exposed here either — only /api/judge sees it.
"""

from fastapi import APIRouter, Depends, Header, HTTPException
from sqlmodel import Session

from ..db import get_db, utc
from ..models import SiteVerifyRequest, SiteVerifyResult
from ..sites import site_for_secret
from ..timing import even_timing
from .sessions import load_session

router = APIRouter(prefix="/api", tags=["siteverify"])


def site_verify(db: Session, site: str, session_id: str) -> SiteVerifyResult:
    s = load_session(db, session_id)
    if s.site != site:
        raise HTTPException(403, "session belongs to another site")
    status = s.status if s.status in ("allowed", "denied", "tarpit") else "pending"
    return SiteVerifyResult(
        status=status,
        decided_at=utc(s.decided_at) if s.decided_at else None,
        action=s.action,
        amount=s.amount,
    )


@router.post("/siteverify", response_model=SiteVerifyResult)
def siteverify(
    req: SiteVerifyRequest,
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> SiteVerifyResult:
    with even_timing():
        scheme, _, secret = (authorization or "").partition(" ")
        site = site_for_secret(secret.strip()) if scheme.lower() == "bearer" else None
        if site is None:
            raise HTTPException(401, "expected Authorization: Bearer <site_secret>")
        return site_verify(db, site, req.session_id)
