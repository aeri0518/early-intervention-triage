"""HTTP entry point: our /api/audit routes plus ADK's standard agent API (and dev UI if ADK_WEB=1).

Run locally:   uvicorn agent.network_audit.server:app --port 8080
Cloud Run:     the Dockerfile runs the same command on $PORT.
"""
from __future__ import annotations

import os
from pathlib import Path

from fastapi.middleware.cors import CORSMiddleware

from .api import router

AGENTS_DIR = str(Path(__file__).resolve().parents[1])  # the repo's agent/ folder
ORIGINS = [o.strip() for o in os.getenv("CORS_ORIGINS", "http://localhost:3000,http://localhost:5173").split(",") if o.strip()]


def create_app():
    if os.getenv("ADK_API", "1") == "1":
        from google.adk.cli.fast_api import get_fast_api_app
        app = get_fast_api_app(agents_dir=AGENTS_DIR, web=os.getenv("ADK_WEB", "0") == "1", allow_origins=ORIGINS)
    else:
        from fastapi import FastAPI
        app = FastAPI(title="First Milestones network audit")
        app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=True,
                           allow_methods=["*"], allow_headers=["*"])
    app.include_router(router)
    return app


app = create_app()
