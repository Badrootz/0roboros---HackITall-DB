"""Site secrets for /api/siteverify (like reCAPTCHA's secret key).

OROBOROS_SITE_KEYS="lumen-bank:<secret>,other-site:<secret>". Unset → a dev-only default.
"""

import hmac
import os

DEV_KEYS = "lumen-bank:dev-only-lumen-secret"


def site_keys() -> dict[str, str]:
    raw = os.environ.get("OROBOROS_SITE_KEYS") or DEV_KEYS
    pairs = (item.split(":", 1) for item in raw.split(",") if ":" in item)
    return {site.strip(): secret.strip() for site, secret in pairs if secret.strip()}


def site_for_secret(secret: str) -> str | None:
    found = None
    for site, key in site_keys().items():
        if hmac.compare_digest(secret.encode(), key.encode()):
            found = site  # keep looping: same time whichever site matches
    return found
