# WineOps Agent Orchestrator — Railway Production Dockerfile
# Uses requirements.prod.txt to exclude ~2GB ML/OCR stack
# Port: Railway injects $PORT env var at runtime (default 8000 for local docker run)

# Pinned by DIGEST (SC-07): a tag moves under you, a digest does not. The tag
# stays beside it so a human can read what it is; bump both together
# (dependabot's docker ecosystem opens the PR).
FROM python:3.11-slim@sha256:7032841967d07aa3353905945dc186901c89b6b319c61425f4439f677a4a8a34

WORKDIR /app

# System dependencies required by golden-path agents:
# - libpq-dev: psycopg2 (Supabase PostgreSQL driver)
# - libglib2.0-0, libsm6, libxext6: transitive deps from pillow/aiohttp
# - libgomp1: some numpy/linear algebra ops
# - build-essential: compile C extensions in some packages
RUN apt-get update && apt-get install -y \
    build-essential \
    libpq-dev \
    libglib2.0-0 \
    libsm6 \
    libxext6 \
    libxrender-dev \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

# Copy only requirements first for Docker layer caching
COPY requirements.prod.txt .
RUN pip install --no-cache-dir -r requirements.prod.txt

# Run as an unprivileged user (SC-07). Several services write caches, audit
# logs and crawl output under /app (data/, metrics files), so the application
# tree is owned by this user; nothing outside /app needs to be writable.
RUN groupadd --system --gid 10001 app \
    && useradd --system --uid 10001 --gid app --home-dir /app --shell /usr/sbin/nologin app \
    && chown app:app /app

# Copy application source (.dockerignore keeps .env*, tests and caches out)
COPY --chown=app:app . .

USER app

# Railway injects $PORT at runtime. Default to 8000 for local docker run.
# Shell form (sh -c) is required for $PORT variable expansion.
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]
