from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from .routers import challenges

app = FastAPI(title="0roboros — The Final CAPTCHA")

app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
app.include_router(challenges.router)


@app.get("/api/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


# In demo mode (`make demo`) FastAPI also serves the built frontend → one URL, one HTTPS tunnel.
DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if DIST.exists():
    app.mount("/", StaticFiles(directory=DIST, html=True), name="frontend")
