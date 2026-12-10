# Structure service

The small backend behind the **Generate on Colab** option in the web app.

The page cannot talk to Colab itself. The `colaboratory` OAuth scope is only
grantable to Google's own clients, so a browser app cannot hold it. This service
holds the account, runs one job at a time, and keeps the result as a static file.

## What it does

| Endpoint | Behaviour |
| --- | --- |
| `POST /api/generate` | Takes `{key, smiles, cid, name}`. Starts one job, answers `{"status": "cached"}` when the structure exists, or `409` when a job is running. There is no queue. |
| `GET /structures/{key}.pdb` | The cached PDB, or 404. |
| `GET /api/status` | The last job: running, done or failed. |
| `GET /api/health` | Liveness. |

A peptide SMILES is cut into residues to recover the sequence, then ColabFold
runs on one Colab GPU (`colab run --gpu T4`). A small molecule is embedded
locally with RDKit ETKDG and MMFF94s. Either result is stored as
`structures/<InChIKey>.pdb` and never recomputed.

## Setup

```powershell
python -m venv .venv
.venv\Scripts\pip install -e ".[test]"
```

The Colab CLI must be authenticated once on the machine. It keeps the token in
the OS keyring, so later runs are silent:

```powershell
pip install google-colab-cli
colab sessions   # the first call opens the OAuth flow
```

## Run

```powershell
$env:COLAB_EXE = "C:\path\to\colab.exe"
$env:ALLOWED_ORIGIN = "https://wolren.github.io"
python -m structure_service
```

`PORT` defaults to 8000 and `HOST` to 127.0.0.1. `STRUCTURES_DIR` and
`STATE_DIR` move the cache and the job record, `COLAB_GPU` picks the accelerator,
and `JOB_TIMEOUT_S` caps a Colab run (default 1800).

## Deploy

The static page needs the service's URL at build time:

```powershell
$env:VITE_STRUCTURE_API = "https://structure.example.org"
```

Without it the button is disabled and the app still shows the cached structures
that ship with the site.

1. Build the image: `docker build -t wikimolgen2-structure .`
2. Copy `structure.env.example` to `structure.env`; set `ALLOWED_ORIGIN` to the
   page's origin and the GPU you want.
3. Give the container the Colab credential, one of:
   - run `colab sessions` once on the host and finish the browser flow (the token
     lands in the OS keyring), or
   - put an authorized-user ADC file at `/data/colab-credentials.json` and set
     `COLAB_AUTH=adc` with `GOOGLE_APPLICATION_CREDENTIALS` pointing at it. The
     flag is inserted before the subcommand, which is where the CLI accepts it.
4. Run it behind TLS:
   `docker run -p 8000:8000 --env-file structure.env -v /srv/structures:/data wikimolgen2-structure`
5. Set `VITE_STRUCTURE_API` to that public URL and rebuild the site.

One job at a time is the abuse limit: a second request is refused, not queued.

## Test

```powershell
.venv\Scripts\python -m pytest
```
