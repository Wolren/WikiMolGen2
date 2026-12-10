"""Turn a request into a PDB: RDKit locally, ColabFold on Colab for a peptide."""

from __future__ import annotations

import re
import subprocess
from importlib import resources

from rdkit import Chem
from rdkit.Chem import AllChem

from structure_service.models import GenerationRequest
from structure_service.settings import Settings

#: Below this many residues ETKDG is faster, and a short peptide embeds reliably.
MIN_COLAB_RESIDUES = 10
#: The twenty standard residues; anything else means the molecule is not a peptide.
AMINO_ACIDS = set("ACDEFGHIKLMNPQRSTVWY")
PDB_PATTERN = re.compile(r"===PDB-START===(.*?)===PDB-END===", re.S)
ANSI_PATTERN = re.compile(r"\x1b\[[0-9;]*m")

#: Backbone bond N-C(=O)-CA. A backbone N carries one H; a side-chain amide is NH2.
BACKBONE = Chem.MolFromSmarts("[NX3;H1][CX3](=[OX1])[CX4]")
#: Proline has no H on its backbone N, and that N sits in a ring.
PROLINE_BACKBONE = Chem.MolFromSmarts("[NX3;R1;H0][CX3](=[OX1])[CX4]")


class GenerationError(Exception):
    """The structure could not be produced."""


def _inchi_key(mol: Chem.Mol) -> str | None:
    """An InChIKey, so tautomers and SMILES spellings of one residue agree."""
    inchi = Chem.MolToInchi(mol)
    return Chem.InchiToInchiKey(inchi) if inchi else None


#: A hydrolysed residue is a free amino acid, so those are the templates.
_RESIDUE_TEMPLATES: dict[str, str] = {
    key: letter
    for letter in sorted(AMINO_ACIDS)
    if (key := _inchi_key(Chem.MolFromSequence(letter))) is not None
}


def peptide_sequence(mol: Chem.Mol) -> str | None:
    """Recover the one-letter sequence from a plain peptide SMILES, or None.

    RDKit's own ``MolToSequence`` needs residue metadata that a SMILES does not
    carry. Here the backbone is cut at every peptide bond, each piece is
    identified as a free amino acid, and the chain is walked from N to C.
    """
    bonds = {
        mol.GetBondBetweenAtoms(match[0], match[1]).GetIdx()
        for pattern in (BACKBONE, PROLINE_BACKBONE)
        for match in mol.GetSubstructMatches(pattern)
    }
    if not bonds:
        return None

    cut = Chem.FragmentOnBonds(mol, sorted(bonds), addDummies=True)
    # The cut leaves a dummy on each side. The carbonyl side becomes OH and the N
    # side becomes H, so each piece is a free amino acid. Atoms are kept, never
    # removed, because the fragment map is in original atom indices.
    editable = Chem.RWMol(cut)
    for atom in editable.GetAtoms():
        if atom.GetAtomicNum() != 0:
            continue
        neighbour = atom.GetNeighbors()[0]
        carbonyl = neighbour.GetSymbol() == "C" and any(
            bond.GetBondType() == Chem.BondType.DOUBLE and bond.GetOtherAtom(neighbour).GetSymbol() == "O"
            for bond in neighbour.GetBonds()
        )
        atom.SetAtomicNum(8 if carbonyl else 1)
        # The dummy label is an isotope marker; it must not survive into the SMILES.
        atom.SetIsotope(0)
    cut = editable.GetMol()
    Chem.SanitizeMol(cut)

    fragments = Chem.GetMolFrags(cut)
    fragment_of = {atom: index for index, atoms in enumerate(fragments) for atom in atoms}
    # The bond's stored direction is arbitrary, so the nitrogen decides the side.
    order: dict[int, int] = {}
    for bond_index in sorted(bonds):
        bond = mol.GetBondWithIdx(bond_index)
        first, second = bond.GetBeginAtomIdx(), bond.GetEndAtomIdx()
        n_atom, c_atom = (
            (first, second) if mol.GetAtomWithIdx(first).GetAtomicNum() == 7 else (second, first)
        )
        order[fragment_of[c_atom]] = fragment_of[n_atom]
    starts = [index for index in range(len(fragments)) if index not in order.values()]
    if len(starts) != 1:
        return None

    pieces = Chem.GetMolFrags(cut, asMols=True)
    sequence = ""
    current = starts[0]
    for _ in range(len(fragments)):
        key = _inchi_key(Chem.RemoveHs(pieces[current]))
        letter = _RESIDUE_TEMPLATES.get(key) if key is not None else None
        if letter is None:
            return None
        sequence += letter
        if current not in order:
            break
        current = order[current]
    return sequence if len(sequence) == len(fragments) else None


def generate_structure(request: GenerationRequest, settings: Settings) -> str:
    """A PDB for the request, by the cheapest route that can work."""
    if not request.smiles:
        raise GenerationError("the request carries no SMILES")
    mol = Chem.MolFromSmiles(request.smiles)
    if mol is None:
        raise GenerationError("the SMILES does not parse")
    sequence = peptide_sequence(mol)
    if sequence is not None and len(sequence) >= MIN_COLAB_RESIDUES:
        return colabfold_structure(sequence, settings)
    return embed_structure(mol)


def embed_structure(mol: Chem.Mol) -> str:
    """3D coordinates with ETKDG, then MMFF94s, or UFF where MMFF has no parameters."""
    mol = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = 42
    if AllChem.EmbedMolecule(mol, params) != 0:
        raise GenerationError("RDKit could not embed a 3D conformer")
    if AllChem.MMFFOptimizeMolecule(mol) == -1:
        AllChem.UFFOptimizeMolecule(mol)
    return Chem.MolToPDBBlock(mol)


def colabfold_structure(sequence: str, settings: Settings) -> str:
    """Predict one peptide fold on a single Colab GPU and read the PDB back."""
    script = resources.files("structure_service").joinpath("colabfold_job.py")
    # The pip install is silent for minutes, so the CLI's 30 s silence timeout would
    # kill it. The subprocess timeout below is the real limit.
    command = [
        settings.colab_exe,
        "run",
        "--gpu",
        settings.gpu,
        "--timeout",
        "0",
        str(script),
        sequence,
    ]
    try:
        result = subprocess.run(
            command, capture_output=True, text=True, timeout=settings.job_timeout_s
        )
    except subprocess.TimeoutExpired as exc:
        raise GenerationError(f"the Colab run passed {settings.job_timeout_s} s") from exc
    output = ANSI_PATTERN.sub("", result.stdout or "")
    match = PDB_PATTERN.search(output)
    if match is None:
        tail = (output + "\n" + ANSI_PATTERN.sub("", result.stderr or ""))[-1200:]
        raise GenerationError(
            f"the Colab run produced no structure (exit {result.returncode}): {tail}"
        )
    return match.group(1).strip() + "\n"
