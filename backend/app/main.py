from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from .db import init_db
from .routers import challenges, demo_bank, devices, judge, sessions, signals, siteverify

init_db()  # create tables if missing (idempotent)

app = FastAPI(title="0roboros — The Final CAPTCHA")

app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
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
SPA_ROUTES = ("bank", "judge", "play")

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
