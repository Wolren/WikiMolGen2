import subprocess

import pytest
from rdkit import Chem

from structure_service.models import GenerationRequest
from structure_service.predictor import (
    GenerationError,
    colabfold_structure,
    embed_structure,
    generate_structure,
    mean_plddt,
    pdb_sequence,
    pdb_to_sdf,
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
    block = Chem.MolFromMolBlock(pdb, removeHs=False)
    assert block is not None
    assert block.GetConformer().Is3D()
    # Hydrogens are explicit, so ethanol has 9 atoms.
    assert block.GetNumAtoms() == 9


def test_a_small_molecule_stays_local(monkeypatch):
    def refuse(_sequence, _settings):
        raise AssertionError("Colab must not be used for a small molecule")

    monkeypatch.setattr("structure_service.predictor.colabfold_structure", refuse)
    result = generate_structure(
        GenerationRequest(key="LFQSCWFLJHTTHZ-UHFFFAOYSA-N", smiles="CCO"), Settings()
    )
    assert Chem.MolFromMolBlock(result.structure) is not None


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


def test_a_predicted_pdb_is_rebuilt_with_real_chemistry():
    from rdkit.Chem import AllChem

    peptide = Chem.MolFromSequence("YGGFL")
    embedded = Chem.AddHs(peptide)
    AllChem.EmbedMolecule(embedded, randomSeed=7)
    pdb = Chem.MolToPDBBlock(embedded)

    sdf = pdb_to_sdf(pdb, "YGGFL")
    mol = Chem.MolFromMolBlock(sdf, removeHs=False)
    assert mol is not None
    assert mol.GetNumConformers() == 1
    assert mol.GetConformer().Is3D()

    # The predicted coordinates land on the reference, and every H is added.
    reference = Chem.MolFromSequence("YGGFL")
    assert mol.GetNumAtoms() == Chem.AddHs(reference).GetNumAtoms()
    assert mol.GetNumBonds() > reference.GetNumBonds()


def test_an_atom_the_prediction_lacks_is_never_left_at_the_origin():
    from rdkit.Chem import AllChem

    embedded = Chem.AddHs(Chem.MolFromSequence("YGGFL"))
    AllChem.EmbedMolecule(embedded, randomSeed=7)
    lines = Chem.MolToPDBBlock(embedded).splitlines()
    # Drop the last atom line: the conversion must place it, not stack it on 0,0,0.
    last_atom = max(i for i, line in enumerate(lines) if line.startswith(("ATOM", "HETATM")))
    truncated = "\n".join(lines[:last_atom] + lines[last_atom + 1 :])

    mol = Chem.MolFromMolBlock(pdb_to_sdf(truncated, "YGGFL"), removeHs=False)
    assert mol is not None
    conf = mol.GetConformer()
    assert all(conf.GetAtomPosition(atom.GetIdx()).Length() > 0.01 for atom in mol.GetAtoms())
    longest = max(
        conf.GetAtomPosition(bond.GetBeginAtomIdx()).Distance(
            conf.GetAtomPosition(bond.GetEndAtomIdx())
        )
        for bond in mol.GetBonds()
    )
    assert longest < 2.0


def test_a_pdb_that_does_not_parse_is_an_error():
    with pytest.raises(GenerationError, match="does not parse"):
        pdb_to_sdf("not a pdb", "YGGFL")


def test_a_prediction_for_another_sequence_is_refused():
    pdb = (
        "ATOM      1  N   TYR A   1       0.000   0.000   0.000  1.00 50.00           N\n"
        "ATOM      2  CA  TYR A   1       1.000   0.000   0.000  1.00 50.00           C\n"
        "ATOM      3  N   GLY A   2       2.000   0.000   0.000  1.00 50.00           N\n"
    )
    source = Chem.MolFromPDBBlock(pdb, sanitize=False, removeHs=False)
    assert pdb_sequence(source) == "YG"
    # The record is a dipeptide, so a build for a longer sequence must refuse it.
    with pytest.raises(GenerationError, match="not the requested"):
        pdb_to_sdf(pdb, "YGGFL")


def test_mean_plddt_reads_the_b_factor_column():
    line = (
        f"{'ATOM':<6}{1:>5} {'N':>4} {'TYR':>4} A{1:>4}   "
        f"{0.0:>8.3f}{0.0:>8.3f}{0.0:>8.3f}{1.0:>6.2f}{57.38:>6.2f}"
        "           N"
    )
    assert line[60:66].strip() == "57.38"
    assert mean_plddt(line + "\n") == pytest.approx(57.38)
    assert mean_plddt("") is None


def test_a_stretched_prediction_bond_is_repaired():
    from rdkit.Chem import AllChem
    from rdkit.Geometry import Point3D

    from structure_service.predictor import _stretched_bonds

    peptide = Chem.AddHs(Chem.MolFromSequence("YGGFL"))
    AllChem.EmbedMolecule(peptide, randomSeed=7)
    conf = peptide.GetConformer()
    # An unrelaxed model can come back with a sidechain bond near 3 A.
    origin = conf.GetAtomPosition(0)
    conf.SetAtomPosition(1, Point3D(origin.x + 3.0, origin.y, origin.z))

    mol = Chem.MolFromMolBlock(pdb_to_sdf(Chem.MolToPDBBlock(peptide), "YGGFL"), removeHs=False)
    assert mol is not None
    assert _stretched_bonds(mol) == []


def test_the_colab_auth_flag_comes_before_the_subcommand(monkeypatch):
    seen = {}

    def capture(command, **_kwargs):
        seen["command"] = command
        return subprocess.CompletedProcess([], 0, "===PDB-START===\nATOM\n===PDB-END===\n", "")

    monkeypatch.setattr(subprocess, "run", capture)
    colabfold_structure("YGGFLRRIRPKLKWDNQK", Settings(colab_exe="colab", colab_auth="adc"))
    command = seen["command"]
    assert command[:3] == ["colab", "--auth", "adc"]
    assert command[3] == "run"
