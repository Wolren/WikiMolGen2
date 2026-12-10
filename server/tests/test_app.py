import threading
from pathlib import Path

from fastapi.testclient import TestClient

from structure_service.app import create_app
from structure_service.models import GenerationResult
from structure_service.settings import Settings

KEY = "LFQSCWFLJHTTHZ-UHFFFAOYSA-N"
PDB = "ATOM      1  N   TYR A   1      0.000   0.000   0.000\n"


def client_for(tmp_path: Path, runner) -> TestClient:
    settings = Settings(structures_dir=tmp_path / "structures", state_dir=tmp_path / "state")
    return TestClient(create_app(settings, runner))


def wait_for_structure(client: TestClient, key: str, timeout_s: float = 5.0):
    deadline = timeout_s
    while deadline > 0:
        response = client.get(f"/structures/{key}.sdf")
        if response.status_code == 200:
            return response
        threading.Event().wait(0.02)
        deadline -= 0.02
    return None


def test_health_answers(tmp_path):
    with client_for(tmp_path, lambda _request: GenerationResult(PDB)) as client:
        assert client.get("/api/health").json() == {"ok": True}


def test_a_bad_key_is_rejected(tmp_path):
    with client_for(tmp_path, lambda _request: GenerationResult(PDB)) as client:
        response = client.post("/api/generate", json={"key": "../../secret"})
        assert response.status_code == 422


def test_the_full_cycle(tmp_path):
    with client_for(tmp_path, lambda _request: GenerationResult(PDB)) as client:
        assert client.get(f"/structures/{KEY}.sdf").status_code == 404
        started = client.post(
            "/api/generate", json={"key": KEY, "smiles": "CC(=O)NC1=CC=CC=C1O"}
        )
        assert started.status_code == 200
        assert started.json() == {"status": "started"}

        cached = wait_for_structure(client, KEY)
        assert cached is not None
        assert cached.text == PDB
        assert cached.headers["content-type"].startswith("chemical/x-mdl-sdfile")

        # The file exists now, so a repeated request is answered from the cache.
        again = client.post("/api/generate", json={"key": KEY})
        assert again.json() == {"status": "cached"}

        status = client.get("/api/status").json()
        assert status["busy"] is False
        assert status["job"]["status"] == "done"


def test_a_second_request_is_refused_while_one_runs(tmp_path):
    gate = threading.Event()

    def runner(_request) -> GenerationResult:
        gate.wait(5)
        return GenerationResult(PDB)

    with client_for(tmp_path, runner) as client:
        assert client.post("/api/generate", json={"key": KEY}).json() == {"status": "started"}
        busy = client.post("/api/generate", json={"key": KEY})
        assert busy.status_code == 409
        assert client.get("/api/status").json()["busy"] is True
        gate.set()
        assert wait_for_structure(client, KEY) is not None


def test_a_failed_job_is_visible_in_the_status(tmp_path):
    def runner(_request) -> GenerationResult:
        raise RuntimeError("the Colab run passed 1800 s")

    with client_for(tmp_path, runner) as client:
        client.post("/api/generate", json={"key": KEY})
        status = client.get("/api/status")
        for _ in range(100):
            job = status.json()["job"]
            if job is not None and job["status"] == "failed":
                break
            threading.Event().wait(0.02)
            status = client.get("/api/status")
        assert "1800" in (status.json()["job"]["error"] or "")
        assert client.get(f"/structures/{KEY}.sdf").status_code == 404


def test_a_non_key_path_is_not_served(tmp_path):
    with client_for(tmp_path, lambda _request: GenerationResult(PDB)) as client:
        assert client.get("/structures/notakey.sdf").status_code == 404

