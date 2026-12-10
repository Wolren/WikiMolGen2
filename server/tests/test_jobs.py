import asyncio
import json
import threading

import pytest

from structure_service.jobs import BusyError, JobManager
from structure_service.models import GenerationRequest, GenerationResult
from structure_service.storage import read_provenance, read_structure, write_structure

KEY = "LFQSCWFLJHTTHZ-UHFFFAOYSA-N"
OTHER = "RGVVBRKBRYZSWJ-UHFFFAOYSA-N"


class Gate:
    """A runner that blocks until the test opens it."""

    def __init__(self) -> None:
        self.opened = threading.Event()
        self.calls: list[str | None] = []

    def __call__(self, request: GenerationRequest) -> GenerationResult:
        self.calls.append(request.smiles)
        self.opened.wait(5)
        return GenerationResult(
            "ATOM      1  N   TYR A   1      0.000   0.000   0.000\n",
            {"method": "test"},
        )


def test_a_second_request_is_refused_not_queued(tmp_path):
    gate = Gate()

    async def scenario():
        jobs = JobManager(tmp_path / "state", tmp_path / "structures", gate)
        assert await jobs.submit(GenerationRequest(key=KEY, smiles="CCO")) == "started"
        with pytest.raises(BusyError):
            await jobs.submit(GenerationRequest(key=OTHER, smiles="CCC"))
        gate.opened.set()
        return jobs, await jobs.wait()

    _jobs, record = asyncio.run(scenario())
    assert record.status == "done"
    assert record.key == KEY
    assert gate.calls == ["CCO"]
    assert read_structure(tmp_path / "structures", KEY) is not None


def test_a_cached_structure_short_circuits(tmp_path):
    write_structure(tmp_path / "structures", KEY, b"ATOM\n")
    gate = Gate()

    async def scenario():
        jobs = JobManager(tmp_path / "state", tmp_path / "structures", gate)
        return await jobs.submit(GenerationRequest(key=KEY))

    assert asyncio.run(scenario()) == "cached"
    assert gate.calls == []


def test_a_failure_is_recorded_and_stores_nothing(tmp_path):
    def runner(_request: GenerationRequest) -> GenerationResult:
        raise RuntimeError("the Colab run passed 1800 s")

    async def scenario():
        jobs = JobManager(tmp_path / "state", tmp_path / "structures", runner)
        await jobs.submit(GenerationRequest(key=KEY))
        return await jobs.wait()

    record = asyncio.run(scenario())
    assert record.status == "failed"
    assert "1800" in (record.error or "")
    assert read_structure(tmp_path / "structures", KEY) is None


def test_a_restart_marks_the_running_job_failed(tmp_path):
    state = tmp_path / "state"
    state.mkdir()
    (state / "job.json").write_text(
        json.dumps(
            {
                "key": KEY,
                "status": "running",
                "started_at": "2026-12-10T10:00:00+00:00",
                "finished_at": None,
                "error": None,
            }
        )
    )
    jobs = JobManager(
        state, tmp_path / "structures", lambda _request: GenerationResult("ATOM\n")
    )
    assert jobs.busy is False
    assert jobs.record is not None
    assert jobs.record.status == "failed"
    assert "restarted" in (jobs.record.error or "")


def test_the_last_job_survives_a_new_manager(tmp_path):
    async def scenario():
        jobs = JobManager(tmp_path / "state", tmp_path / "structures", lambda _r: GenerationResult("ATOM\n"))
        await jobs.submit(GenerationRequest(key=KEY))
        return await jobs.wait()

    asyncio.run(scenario())
    reloaded = JobManager(tmp_path / "state", tmp_path / "structures", lambda _r: GenerationResult("ATOM\n"))
    assert reloaded.record is not None
    assert reloaded.record.status == "done"
    assert reloaded.busy is False

def test_a_finished_job_writes_provenance_beside_the_structure(tmp_path):
    def runner(_request: GenerationRequest) -> GenerationResult:
        return GenerationResult("ATOM\n", {"method": "colabfold", "sequence": "YGGFL"})

    async def scenario():
        jobs = JobManager(tmp_path / "state", tmp_path / "structures", runner)
        await jobs.submit(GenerationRequest(key=KEY, smiles="CCO", name="ethanol"))
        return await jobs.wait()

    record = asyncio.run(scenario())
    assert record.status == "done"
    saved = read_provenance(tmp_path / "structures", KEY)
    assert saved is not None
    assert saved["key"] == KEY
    assert saved["predictor"] == {"method": "colabfold", "sequence": "YGGFL"}
    assert saved["request"] == {"smiles": "CCO", "name": "ethanol"}

