"""The request shape the service accepts, and the result it returns."""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class GenerationRequest:
    """A structure to build: the cache key, and what the predictor may need."""

    key: str
    smiles: str | None = None
    cid: int | None = None
    name: str | None = None


@dataclass(frozen=True)
class GenerationResult:
    """A runner's output: the structure text, plus facts worth keeping about it."""

    structure: str
    #: Method, sequence, mean pLDDT: written beside the structure for provenance.
    provenance: dict[str, str] = field(default_factory=dict)
