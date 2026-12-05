"""Same response time for every outcome, so a bot can't tell a tarpit from a real success by timing.

Endpoints a bot can touch (claim, verify with a session, siteverify) run inside `even_timing()`:
the response is held until at least OROBOROS_MIN_RESPONSE_MS (+ a little jitter) have passed.
"""

import os
import random
import time
from collections.abc import Iterator
from contextlib import contextmanager

JITTER_MS = 40


def min_ms() -> float:
    return float(os.environ.get("OROBOROS_MIN_RESPONSE_MS", "250"))


@contextmanager
def even_timing() -> Iterator[None]:
    start = time.monotonic()
    yield
    target = min_ms()
    if target <= 0:
        return
    wait = (target + random.uniform(0, JITTER_MS)) / 1000 - (time.monotonic() - start)
    if wait > 0:
        time.sleep(wait)
