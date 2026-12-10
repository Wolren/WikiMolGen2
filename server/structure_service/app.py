"""HTTP surface: ask for a structure, poll for it, read the cached file."""

from __future__ import annotations

from fastapi import FastAPI, HTTPException, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from structure_service.jobs import BusyError, JobManager, Runner
from structure_service.models import GenerationRequest
from structure_service.predictor import generate_structure
from structure_service.settings import Settings
from structure_service.storage import InvalidKey, check_key, read_structure


class GenerateBody(BaseModel):
    key: str
    smiles: str | None = None
    cid: int | None = None
    name: str | None = None


def create_app(
    settings: Settings | None = None,
    runner: Runner | None = None,
) -> FastAPI:
    """Build the app; a test injects its own settings and runner."""
    config = settings or Settings.from_env()
    build = runner or (lambda request: generate_structure(request, config))
    jobs = JobManager(config.state_dir, config.structures_dir, build)

    app = FastAPI(title="WikiMolGen 2 structure service", version="0.1.0")
    app.state.jobs = jobs
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[config.allowed_origin],
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )

    @app.get("/api/health")
    def health() -> dict[str, bool]:
        return {"ok": True}

    @app.get("/api/status")
    def status() -> dict[str, object]:
        record = jobs.record
        return {
            "busy": jobs.busy,
            "job": None
            if record is None
            else {
                "key": record.key,
                "status": record.status,
                "started_at": record.started_at,
                "finished_at": record.finished_at,
                "error": record.error,
            },
        }

    @app.post("/api/generate")
    async def generate(body: GenerateBody) -> dict[str, str]:
        try:
            check_key(body.key)
        except InvalidKey as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        request = GenerationRequest(
            key=body.key, smiles=body.smiles, cid=body.cid, name=body.name
        )
        try:
            outcome = await jobs.submit(request)
        except BusyError as exc:
            raise HTTPException(
                status_code=409, detail="a structure job is already running"
            ) from exc
        return {"status": outcome}

    @app.get("/structures/{key}.sdf")
    def structure(key: str) -> Response:
        try:
            data = read_structure(config.structures_dir, key)
        except InvalidKey as exc:
            raise HTTPException(status_code=404, detail="not a structure key") from exc
        if data is None:
            raise HTTPException(status_code=404, detail="not generated yet")
        # A key names immutable content, so a browser may keep it forever.
        return Response(
            content=data,
            media_type="chemical/x-mdl-sdfile",
            headers={"cache-control": "public, max-age=31536000, immutable"},
        )

    return app


def main() -> None:
    import os

    import uvicorn

    uvicorn.run(
        create_app(),
        host=os.environ.get("HOST", "127.0.0.1"),
        port=int(os.environ.get("PORT", "8000")),
    )
