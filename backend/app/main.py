from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .db import init_db
from .routers import challenges, demo_bank, devices, judge, sessions, signals, siteverify

init_db()  # create tables if missing (idempotent)

app = FastAPI(title="0roboros — The Final CAPTCHA")

app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
# The shared URL (Tailscale Funnel from one laptop) is slow: compress (wasm 15 MB -> 4 MB) and let browsers cache.
app.add_middleware(GZipMiddleware, minimum_size=1024, compresslevel=6)

# /assets/* names carry a content hash (Vite) -> cache forever. mediapipe wasm + hand model change only on
# `npm install` / `make setup` -> one day. HTML (index.html, SPA routes) -> always revalidate (ETag) so a new
# build shows up on refresh. API responses are left alone.
CACHE_RULES = (
    ("/assets/", "public, max-age=31536000, immutable"),
    ("/mediapipe/", "public, max-age=86400"),
    ("/models/", "public, max-age=86400"),
)


@app.middleware("http")
async def cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/api/") or path.startswith("/demo-bank/"):
        return response
    for prefix, value in CACHE_RULES:
        if path.startswith(prefix):
            if response.status_code == 200:
                response.headers["Cache-Control"] = value
            return response
    if response.headers.get("content-type", "").startswith("text/html"):
        response.headers["Cache-Control"] = "no-cache"
    return response


app.include_router(challenges.router)
app.include_router(devices.router)
app.include_router(sessions.router)
app.include_router(signals.router)
app.include_router(judge.router)
app.include_router(siteverify.router)
app.include_router(demo_bank.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# In demo mode (`make demo`) FastAPI also serves the built frontend → one URL, one HTTPS tunnel.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
SPA_ROUTES = ("bank", "judge", "phone", "play")

if DIST.exists():
    # SPA fallback: client-side routes must serve index.html on refresh / deep link.
    def _index() -> FileResponse:
        return FileResponse(DIST / "index.html")

    for _route in SPA_ROUTES:
        app.add_api_route(f"/{_route}", _index, methods=["GET"], include_in_schema=False)
        app.add_api_route(
            f"/{_route}/{{rest:path}}", _index, methods=["GET"], include_in_schema=False
        )

    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
