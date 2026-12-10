# Structure service: single-flight Colab structure generation for WikiMolGen 2.
#
#   docker build -t wikimolgen2-structure .
#   docker run -p 8000:8000 --env-file structure.env \
#     -v /srv/structures:/data/structures wikimolgen2-structure
FROM python:3.12-slim

# RDKit needs no display, the Colab CLI needs node-free pure Python, git is not used.
WORKDIR /app

COPY pyproject.toml ./
COPY structure_service ./structure_service
RUN pip install --no-cache-dir . fastapi uvicorn

# The Colab CLI is what talks to the GPU account.
RUN pip install --no-cache-dir google-colab-cli

ENV HOST=0.0.0.0 \
    PORT=8000 \
    STRUCTURES_DIR=/data/structures \
    STATE_DIR=/data/state

VOLUME ["/data"]
EXPOSE 8000

CMD ["python", "-m", "structure_service"]
