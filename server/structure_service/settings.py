"""Configuration for the structure service, all from the environment."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class Settings:
    """Where the service keeps its files, and how it calls Colab."""

    structures_dir: Path = ROOT / "structures"
    state_dir: Path = ROOT / "state"
    colab_exe: str = "colab"
    #: Extra auth for a host without a keyring: "adc" reads GOOGLE_APPLICATION_CREDENTIALS.
    colab_auth: str = ""
    gpu: str = "T4"
    allowed_origin: str = "*"
    job_timeout_s: int = 1800

    @classmethod
    def from_env(cls) -> Settings:
        return cls(
            structures_dir=Path(os.environ.get("STRUCTURES_DIR", ROOT / "structures")),
            state_dir=Path(os.environ.get("STATE_DIR", ROOT / "state")),
            colab_exe=os.environ.get("COLAB_EXE", "colab"),
            colab_auth=os.environ.get("COLAB_AUTH", ""),
            gpu=os.environ.get("COLAB_GPU", "T4"),
            allowed_origin=os.environ.get("ALLOWED_ORIGIN", "*"),
            job_timeout_s=int(os.environ.get("JOB_TIMEOUT_S", "1800")),
        )
