"""Run on the Colab VM: predict one peptide and print the PDB between markers.

The service starts this with ``colab run --gpu T4`` and reads the markers from
stdout. Everything outside them is progress noise and is ignored.
"""

import glob
import os
import subprocess
import sys

sequence = sys.argv[1]
work = "/content/generation"
os.makedirs(work, exist_ok=True)
fasta = os.path.join(work, "query.fasta")
with open(fasta, "w") as handle:
    handle.write(">query\n" + sequence + "\n")

subprocess.run(
    [sys.executable, "-m", "pip", "install", "-q", "colabfold[alphafold]"],
    check=True,
)
subprocess.run(
    [
        "colabfold_batch",
        fasta,
        os.path.join(work, "out"),
        "--num-recycle",
        "6",
        "--num-models",
        "1",
        "--model-type",
        "alphafold2_ptm",
        "--rank",
        "plddt",
    ],
    check=True,
)
best = sorted(glob.glob(os.path.join(work, "out", "*_rank_001_*.pdb")))[0]
print("===PDB-START===")
print(open(best).read())
print("===PDB-END===")
