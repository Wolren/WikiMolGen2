"""Structure files on disk: the static cache the app reads."""

from __future__ import annotations

import json
import re
from pathlib import Path

#: An InChIKey is 14-10-1 characters of upper case letters and hyphens.
KEY_PATTERN = re.compile(r"^[A-Z]{14}-[A-Z]{10}-[A-Z]$")


class InvalidKey(ValueError):
    """The key is not an InChIKey, so it cannot name a file."""


def check_key(key: str) -> str:
    if not KEY_PATTERN.match(key):
        raise InvalidKey(f"not an InChIKey: {key!r}")
    return key


def structure_path(structures_dir: Path, key: str) -> Path:
    return structures_dir / f"{check_key(key)}.sdf"


def read_structure(structures_dir: Path, key: str) -> bytes | None:
    """The cached PDB, or None when it was never generated."""
    try:
        data = structure_path(structures_dir, key).read_bytes()
    except FileNotFoundError:
        return None
    return data or None


def write_structure(structures_dir: Path, key: str, data: bytes) -> Path:
    """Store an SDF atomically, so a reader never sees half a file."""
    structures_dir.mkdir(parents=True, exist_ok=True)
    path = structure_path(structures_dir, key)
    tmp = path.with_suffix(".sdf.tmp")
    tmp.write_bytes(data)
    tmp.replace(path)
    return path


def provenance_path(structures_dir: Path, key: str) -> Path:
    return structures_dir / f"{check_key(key)}.json"


def read_provenance(structures_dir: Path, key: str) -> dict[str, object] | None:
    """What is known about a cached structure: method, sequence, dates."""
    try:
        return json.loads(provenance_path(structures_dir, key).read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def write_provenance(structures_dir: Path, key: str, data: dict[str, object]) -> Path:
    """Store the provenance beside the structure, atomically."""
    structures_dir.mkdir(parents=True, exist_ok=True)
    path = provenance_path(structures_dir, key)
    tmp = path.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, indent=2, sort_keys=True), encoding="utf-8")
    tmp.replace(path)
    return path
