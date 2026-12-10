"""Turn a request into a PDB: RDKit locally, ColabFold on Colab for a peptide."""

from __future__ import annotations

import re
import subprocess
from importlib import resources

from rdkit import Chem
from rdkit.Chem import AllChem
from rdkit.Geometry import Point3D

from structure_service.models import GenerationRequest, GenerationResult
from structure_service.settings import Settings

#: Bond length used to place an atom the prediction does not have.
FALLBACK_BOND = 1.25
#: A bond longer than this multiple of the two covalent radii is a geometry fault.
LONG_BOND_RATIO = 1.3

#: Three-letter residue names to one letter, for checking a prediction's sequence.
_THREE_TO_ONE = {
    "ALA": "A", "ARG": "R", "ASN": "N", "ASP": "D", "CYS": "C",
    "GLN": "Q", "GLU": "E", "GLY": "G", "HIS": "H", "ILE": "I",
    "LEU": "L", "LYS": "K", "MET": "M", "PHE": "F", "PRO": "P",
    "SER": "S", "THR": "T", "TRP": "W", "TYR": "Y", "VAL": "V",
}


def pdb_sequence(mol: Chem.Mol) -> str | None:
    """The one-letter sequence of a PDB molecule, or None if a residue is unknown.

    Read from residue names, not coordinates, so it can be compared with the
    sequence a structure was supposed to be predicted from.
    """
    by_number: dict[int, str] = {}
    for atom in mol.GetAtoms():
        info = atom.GetPDBResidueInfo()
        if info is None:
            continue
        letter = _THREE_TO_ONE.get(info.GetResidueName().strip().upper())
        if letter is None:
            return None
        by_number.setdefault(info.GetResidueNumber(), letter)
    if not by_number:
        return None
    return "".join(by_number[number] for number in sorted(by_number))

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


def generate_structure(request: GenerationRequest, settings: Settings) -> GenerationResult:
    """An SDF for the request, by the cheapest route that can work."""
    if not request.smiles:
        raise GenerationError("the request carries no SMILES")
    mol = Chem.MolFromSmiles(request.smiles)
    if mol is None:
        raise GenerationError("the SMILES does not parse")
    sequence = peptide_sequence(mol)
    if sequence is not None and len(sequence) >= MIN_COLAB_RESIDUES:
        # The page renders SDF records, so a predicted PDB is rebuilt with real
        # bond orders and hydrogens before it is cached.
        pdb = colabfold_structure(sequence, settings)
        provenance = {"method": "colabfold", "sequence": sequence}
        confidence = mean_plddt(pdb)
        if confidence is not None:
            provenance["mean_plddt"] = f"{confidence:.1f}"
        return GenerationResult(pdb_to_sdf(pdb, sequence), provenance)
    return GenerationResult(embed_structure(mol), {"method": "rdkit-etkdg"})


def mean_plddt(pdb_text: str) -> float | None:
    """Mean confidence from a predicted PDB's B-factor column, or None."""
    values = []
    for line in pdb_text.splitlines():
        if line.startswith(("ATOM", "HETATM")) and len(line) >= 66:
            try:
                values.append(float(line[60:66]))
            except ValueError:
                continue
    return sum(values) / len(values) if values else None


def pdb_to_sdf(pdb_text: str, sequence: str) -> str:
    """Rebuild a predicted PDB as an SDF with bond orders and hydrogens.

    A PDB carries coordinates only. The molecule comes from the sequence, and
    the predicted coordinates are copied onto it by residue number and atom name.
    """
    source = Chem.MolFromPDBBlock(pdb_text, sanitize=False, removeHs=False)
    if source is None or source.GetNumConformers() == 0:
        raise GenerationError("the predicted PDB does not parse")
    found = pdb_sequence(source)
    if found is not None and found != sequence:
        # A prediction for another sequence would be rebuilt onto the wrong
        # molecule, which is how a figure once got a wrong residue.
        raise GenerationError(f"the prediction is {found}, not the requested {sequence}")
    source_conf = source.GetConformer()
    by_name = {}
    for atom in source.GetAtoms():
        info = atom.GetPDBResidueInfo()
        if info is None:
            continue
        by_name[(info.GetResidueNumber(), info.GetName().strip())] = source_conf.GetAtomPosition(
            atom.GetIdx()
        )

    reference = Chem.MolFromSequence(sequence)
    if reference is None:
        raise GenerationError("the sequence does not build a molecule")
    positions = {}
    for atom in reference.GetAtoms():
        info = atom.GetPDBResidueInfo()
        found = by_name.get((info.GetResidueNumber(), info.GetName().strip()))
        if found is not None:
            positions[atom.GetIdx()] = found
    if len(positions) < reference.GetNumAtoms() // 2:
        raise GenerationError(
            f"the prediction matches {len(positions)} of {reference.GetNumAtoms()} atoms"
        )

    positions = _place_missing(reference, positions)
    conf = Chem.Conformer(reference.GetNumAtoms())
    for index, position in positions.items():
        conf.SetAtomPosition(index, position)
    reference.AddConformer(conf)

    with_hydrogens = Chem.AddHs(reference, addCoords=True)
    _repair_geometry(with_hydrogens)
    Chem.AssignStereochemistryFrom3D(with_hydrogens)
    return Chem.MolToMolBlock(with_hydrogens)


def _stretched_bonds(mol: Chem.Mol) -> list[tuple[int, int, float]]:
    """Bonds far longer than their covalent radii allow, as (begin, end, expected)."""
    table = Chem.GetPeriodicTable()
    conf = mol.GetConformer()
    found = []
    for bond in mol.GetBonds():
        begin, end = bond.GetBeginAtom(), bond.GetEndAtom()
        expected = table.GetRcovalent(begin.GetAtomicNum()) + table.GetRcovalent(
            end.GetAtomicNum()
        )
        length = conf.GetAtomPosition(begin.GetIdx()).Distance(conf.GetAtomPosition(end.GetIdx()))
        if length > expected * LONG_BOND_RATIO:
            found.append((begin.GetIdx(), end.GetIdx(), expected))
    return found


def _repair_geometry(mol: Chem.Mol) -> int:
    """Relax bonds the prediction left stretched, keeping the rest of the fold fixed.

    A ColabFold model is not energy-minimised, so a sidechain can come back with a
    bond near 3 A. Minimising only the neighbourhood of those bonds removes the
    fault without moving the predicted fold. Returns the number of bonds repaired.
    """
    stretched = _stretched_bonds(mol)
    if not stretched:
        return 0

    free: set[int] = set()
    frontier = {index for bond in stretched for index in bond[:2]}
    free |= frontier
    for _depth in range(2):
        frontier = {
            neighbour.GetIdx()
            for index in frontier
            for neighbour in mol.GetAtomWithIdx(index).GetNeighbors()
        }
        free |= frontier

    props = AllChem.MMFFGetMoleculeProperties(mol)
    field = AllChem.MMFFGetMoleculeForceField(mol, props, confId=0) if props else None
    if field is None:
        field = AllChem.UFFGetMoleculeForceField(mol, confId=0)
    if field is None:
        return 0
    for atom in mol.GetAtoms():
        if atom.GetIdx() not in free:
            field.AddFixedPoint(atom.GetIdx())
    field.Minimize(maxIts=2000)
    return len(stretched)


def _place_missing(reference: Chem.Mol, positions: dict[int, Point3D]) -> dict[int, Point3D]:
    """Place every atom the prediction lacks near its neighbours.

    Leaving them at the origin draws bonds across the whole molecule.
    """
    for atom in reference.GetAtoms():
        index = atom.GetIdx()
        if index in positions:
            continue
        anchored = [n.GetIdx() for n in atom.GetNeighbors() if n in positions]
        if not anchored:
            centroid = [sum(p[axis] for p in positions.values()) / max(1, len(positions)) for axis in range(3)]
            positions[index] = Point3D(*centroid)
            continue
        anchor = anchored[0]
        base = positions[anchor]
        away = [0.0, 0.0, 0.0]
        for other in reference.GetAtomWithIdx(anchor).GetNeighbors():
            other_pos = positions.get(other.GetIdx())
            if other_pos is None or other.GetIdx() == index:
                continue
            for axis in range(3):
                away[axis] += base[axis] - other_pos[axis]
        length = sum(value * value for value in away) ** 0.5
        if length < 1e-6:
            away, length = [1.0, 0.0, 0.0], 1.0
        positions[index] = Point3D(
            *(base[axis] + FALLBACK_BOND * away[axis] / length for axis in range(3))
        )
    return positions


def embed_structure(mol: Chem.Mol) -> str:
    """3D coordinates with ETKDG, then MMFF94s, or UFF where MMFF has no parameters."""
    mol = Chem.AddHs(mol)
    params = AllChem.ETKDGv3()
    params.randomSeed = 42
    if AllChem.EmbedMolecule(mol, params) != 0:
        raise GenerationError("RDKit could not embed a 3D conformer")
    if AllChem.MMFFOptimizeMolecule(mol) == -1:
        AllChem.UFFOptimizeMolecule(mol)
    return Chem.MolToMolBlock(mol)


def colabfold_structure(sequence: str, settings: Settings) -> str:
    """Predict one peptide fold on a single Colab GPU and read the PDB back."""
    script = resources.files("structure_service").joinpath("colabfold_job.py")
    # The pip install is silent for minutes, so the CLI's 30 s silence timeout would
    # kill it. The subprocess timeout below is the real limit.
    # The auth flag is a global option, so it must precede the subcommand; a host
    # without a keyring authenticates with an ADC file instead.
    command = [
        settings.colab_exe,
        *(["--auth", settings.colab_auth] if settings.colab_auth else []),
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
