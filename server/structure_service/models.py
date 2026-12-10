"""The one request shape the service accepts."""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class GenerationRequest:
    """A structure to build: the cache key, and what the predictor may need."""

    key: str
    smiles: str | None = None
    cid: int | None = None
    name: str | None = None
