import os
import tempfile

# Tests use their own throwaway SQLite file, never backend/data/oroboros.db.
os.environ["OROBOROS_DB"] = os.path.join(tempfile.mkdtemp(), "test.db")
