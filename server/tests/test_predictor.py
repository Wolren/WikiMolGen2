import subprocess

import pytest
from rdkit import Chem

from structure_service.models import GenerationRequest
from structure_service.predictor import (
    GenerationError,
    colabfold_structure,
    embed_structure,
    generate_structure,
    peptide_sequence,
)
from structure_service.settings import Settings


def test_a_peptide_is_recognised_and_ethanol_is_not():
    peptide = Chem.MolFromSequence("YGGFL")
    assert peptide_sequence(peptide) == "YGGFL"
    assert peptide_sequence(Chem.MolFromSmiles("CCO")) is None


def test_a_peptide_is_recognised_from_plain_smiles():
    # A PubChem SMILES carries no residue metadata, so the sequence is recovered
    # by cutting the backbone, not by RDKit's MolToSequence.
    smiles = Chem.MolToSmiles(Chem.MolFromSequence("YGGFLRRIRPKLKWDNQKRYGGFLRRQFKVVT"))
    assert peptide_sequence(Chem.MolFromSmiles(smiles)) == "YGGFLRRIRPKLKWDNQKRYGGFLRRQFKVVT"


def test_embedding_gives_3d_atoms():
    mol = Chem.MolFromSmiles("CCO")
    pdb = embed_structure(mol)
    block = Chem.MolFromPDBBlock(pdb, removeHs=False)
    assert block is not None
    assert block.GetConformer().Is3D()
    # Hydrogens are explicit, so ethanol has 9 atoms.
    assert block.GetNumAtoms() == 9


def test_a_small_molecule_stays_local(monkeypatch):
    def refuse(_sequence, _settings):
        raise AssertionError("Colab must not be used for a small molecule")

    monkeypatch.setattr("structure_service.predictor.colabfold_structure", refuse)
    pdb = generate_structure(
        GenerationRequest(key="LFQSCWFLJHTTHZ-UHFFFAOYSA-N", smiles="CCO"), Settings()
    )
    assert Chem.MolFromPDBBlock(pdb) is not None


def test_no_smiles_is_an_error():
    with pytest.raises(GenerationError):
        generate_structure(GenerationRequest(key="LFQSCWFLJHTTHZ-UHFFFAOYSA-N"), Settings())


def test_the_colab_output_is_read_between_markers(monkeypatch):
    output = (
        "[colab] Allocating runtime...\n"
        "\x1b[32msome progress\x1b[0m\n"
        "===PDB-START===\nMODEL 1\nATOM      1  N   TYR A   1      0.000   0.000   0.000\nENDMDL\n===PDB-END===\n"
    )
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_args, **_kwargs: subprocess.CompletedProcess([], 0, output, ""),
    )
    pdb = colabfold_structure("YGGFLRRIRPKLKWDNQK", Settings(colab_exe="colab"))
    assert pdb.startswith("MODEL 1")
    assert "ATOM" in pdb
    assert "\x1b" not in pdb


def test_a_run_without_markers_is_an_error(monkeypatch):
    monkeypatch.setattr(
        subprocess,
        "run",
        lambda *_args, **_kwargs: subprocess.CompletedProcess([], 1, "boom", ""),
    )
    with pytest.raises(GenerationError, match="no structure"):
        colabfold_structure("YGGFLRRIRPKLKWDNQK", Settings())


def test_a_timeout_is_an_error(monkeypatch):
    def timeout(*_args, **_kwargs):
        raise subprocess.TimeoutExpired("colab", 1)

    monkeypatch.setattr(subprocess, "run", timeout)
    with pytest.raises(GenerationError, match="passed"):
        colabfold_structure("YGGFLRRIRPKLKWDNQK", Settings())
