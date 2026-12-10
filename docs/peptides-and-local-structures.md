# Peptides and local structure files

WikiMolGen 2 draws what PubChem or RCSB serves. A large peptide such as dynorphin
(1-32) has a 2D record at PubChem and no 3D one, because PubChem only computes a
conformer below 50 heavy atoms and 15 rotatable bonds. The page then has nothing to
render. The same is true for any structure you build yourself.

This page covers the two ways around that: opening a structure file you already
have, and getting one for a peptide.

## Opening a structure file

The lookup panel has an **Or open a structure file** field. It accepts `.pdb`,
`.ent`, `.sdf`, `.mol` and `.mdl`.

- A **PDB** file goes through the protein path. It gets the protein looks, the
  ligand, water and label switches, and the Commons markup. The name comes from the
  `TITLE` record, or from the file name.
- An **SDF or MOL** file goes through the compound path. The title line names the
  figure, and the same bytes feed both the 3D view and the 2D depiction.

Nothing is uploaded. The file is read in the browser, and no metadata lookup runs
for it, so the infobox fields that PubChem, Wikidata and Wikipedia would fill stay
empty.

## Predicted structures in the app

When PubChem has no 3D record, the app does three things in order:

1. It looks for a cached prediction at `structures/<InChIKey>.sdf` beside the
   app. A file there is loaded instead of the flat 2D record, and the status
   line names what a sibling `<InChIKey>.json` records: the method, the sequence
   length and the mean pLDDT.
2. If there is none, it shows the **Generate on Colab** row. The button asks the
   structure service for a prediction. One job runs at a time and there is no
   queue: a second request is refused.
3. The service writes the finished PDB to its cache, and the figure appears
   without a reload of the page.

The service is optional. Without a configured service the row explains that
the deployment has none, and the cached structures that ship with the site
still work. The service and its deployment notes are in
[`server/README.md`](../server/README.md).

## Getting a PDB for a peptide

Use one of these when the peptide has no 3D record:

- **PEP-FOLD4** (`https://bioserv.rpbs.univ-paris-diderot.fr/services/PEP-FOLD4/`):
  a web server for 5 to 40 residues that models pH and ionic strength. No GPU.
  Download the best model as PDB.
- **ColabFold** on Google Colab: AlphaFold2 weights for a sequence, on a free T4.
  It is the stronger predictor for a folded peptide, and the honest choice for a
  flexible one only tells you that its low-confidence regions are real.

For example, dynorphin (1-32) was predicted with ColabFold, two models and six
recycles, on a free T4 runtime:

```text
>dynorphin_1_32
YGGFLRRIRPKLKWDNQKRYGGFLRRDFKVVT
```

```sh
colabfold_batch dynorphin_1_32.fasta out/ --num-recycle 6 --num-models 2
```

The top ranked `*_unrelaxed_rank_001_*.pdb` is the file to open. Expect a flexible
peptide to look stringy rather than compact. That is the prediction, not a render
failure.

## What to keep in mind

- A predicted model is one snapshot, not a structure. Say so when the figure goes
  in an article.
- AlphaFold writes heavy atoms only. Add hydrogens in the viewer or a modelling
  tool if the figure needs them.
- The pLDDT confidence sits in the B-factor column, so the B-factor colour mode
  shows where the model trusts itself.
