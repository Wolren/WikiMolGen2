"""One structure job at a time, with no queue.

A second request while a job runs is refused, not parked. The last job is kept
on disk so a poll after a restart reads a failure instead of a stuck "running".
"""

from __future__ import annotations

import asyncio
import json
from collections.abc import Callable
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from pathlib import Path

from structure_service.models import GenerationRequest, GenerationResult
from structure_service.storage import read_structure, write_provenance, write_structure


class BusyError(Exception):
    """A job is already running; the caller must retry later, not wait in a queue."""


@dataclass
class JobRecord:
    key: str
    #: running, done or failed.
    status: str
    started_at: str
    finished_at: str | None = None
    error: str | None = None


#: Builds a structure from a request; raises anything on failure.
Runner = Callable[[GenerationRequest], GenerationResult]


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class JobManager:
    """Runs at most one structure job and keeps its last state on disk."""

    def __init__(self, state_dir: Path, structures_dir: Path, runner: Runner) -> None:
        self._state_dir = state_dir
        self._structures_dir = structures_dir
        self._runner = runner
        self._record: JobRecord | None = self._load()
        self._task: asyncio.Task[None] | None = None
        if self._record is not None and self._record.status == "running":
            # The Colab runtime died with the old process, so nothing can resume.
            self._record = JobRecord(
                key=self._record.key,
                status="failed",
                started_at=self._record.started_at,
                finished_at=_now(),
                error="the service restarted during the job",
            )
            self._save()

    @property
    def record(self) -> JobRecord | None:
        return self._record

    @property
    def busy(self) -> bool:
        return self._record is not None and self._record.status == "running"

    async def submit(self, request: GenerationRequest) -> str:
        """Start a job, or say the structure is already cached. Refuses when busy."""
        if read_structure(self._structures_dir, request.key) is not None:
            return "cached"
        if self.busy:
            raise BusyError(request.key)
        self._record = JobRecord(key=request.key, status="running", started_at=_now())
        self._save()
        self._task = asyncio.create_task(self._run(request))
        return "started"

    async def _run(self, request: GenerationRequest) -> None:
        started = self._record.started_at if self._record is not None else _now()
        try:
            result = await asyncio.to_thread(self._runner, request)
            write_structure(self._structures_dir, request.key, result.structure.encode())
            write_provenance(
                self._structures_dir,
                request.key,
                {
                    "key": request.key,
                    "status": "done",
                    "started_at": started,
                    "finished_at": _now(),
                    "request": {
                        name: value
                        for name, value in (
                            ("smiles", request.smiles),
                            ("cid", request.cid),
                            ("name", request.name),
                        )
                        if value is not None
                    },
                    "predictor": result.provenance,
                },
            )
            self._record = JobRecord(
                key=request.key, status="done", started_at=started, finished_at=_now()
            )
        except Exception as exc:  # noqa: BLE001 - the poller must see every failure
            self._record = JobRecord(
                key=request.key,
                status="failed",
                started_at=started,
                finished_at=_now(),
                error=str(exc),
            )
        finally:
            self._save()

    async def wait(self) -> JobRecord:
        """Wait for the running job, for tests and shutdown."""
        if self._task is not None:
            await self._task
        if self._record is None:
            raise RuntimeError("no job was ever submitted")
        return self._record

    def _state_path(self) -> Path:
        return self._state_dir / "job.json"

    def _load(self) -> JobRecord | None:
        try:
            raw = json.loads(self._state_path().read_text(encoding="utf-8"))
        except (FileNotFoundError, json.JSONDecodeError):
            return None
        try:
            return JobRecord(**raw)
        except TypeError:
            return None

    def _save(self) -> None:
        self._state_dir.mkdir(parents=True, exist_ok=True)
        path = self._state_path()
        tmp = path.with_suffix(".json.tmp")
        tmp.write_text(
            json.dumps(asdict(self._record) if self._record else None, indent=2),
            encoding="utf-8",
        )
        tmp.replace(path)
