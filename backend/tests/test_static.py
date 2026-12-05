"""Gzip + cache headers for the built frontend (only when frontend/dist exists)."""

import pytest
from fastapi.testclient import TestClient

from app.main import DIST, app

client = TestClient(app)
needs_dist = pytest.mark.skipif(not DIST.exists(), reason="frontend not built")


@needs_dist
def test_html_revalidates_and_spa_routes_work():
    for path in ("/", "/bank", "/phone", "/play", "/judge"):
        r = client.get(path)
        assert r.status_code == 200, path
        assert r.headers["cache-control"] == "no-cache", path


@needs_dist
def test_hashed_assets_are_immutable_and_gzipped():
    js = next((DIST / "assets").glob("*.js")).name
    r = client.get(f"/assets/{js}", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200
    assert "immutable" in r.headers["cache-control"]
    assert r.headers["content-encoding"] == "gzip"


def test_api_has_no_cache_header():
    r = client.get("/api/health", headers={"Accept-Encoding": "gzip"})
    assert "cache-control" not in r.headers
