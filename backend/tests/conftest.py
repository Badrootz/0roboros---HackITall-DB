import os
import tempfile

# Tests use their own throwaway SQLite file, never backend/data/oroboros.db.
os.environ["OROBOROS_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
os.environ["OROBOROS_MIN_RESPONSE_MS"] = (
    "0"  # even_timing off by default; tests that need it set it
)
