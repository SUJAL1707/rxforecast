# Build from the repository root so the sample data is included:
#   docker build -f api/Dockerfile -t rxforecast-api .
#   docker run --rm -p 8000:8000 -e ALLOWED_ORIGINS=http://localhost:5173 rxforecast-api
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    OMP_NUM_THREADS=1 \
    OPENBLAS_NUM_THREADS=1 \
    HOST=0.0.0.0 \
    PORT=8000 \
    DATA_DIR=/app/data

WORKDIR /app/api

COPY api/requirements.txt .
RUN pip install -r requirements.txt

COPY data/salesdaily.csv data/salesweekly.csv data/salesmonthly.csv /app/data/
COPY api/app ./app
COPY api/models ./models

RUN useradd --create-home appuser
USER appuser

EXPOSE 8000
CMD ["sh", "-c", "exec uvicorn app.main:app --host \"$HOST\" --port \"$PORT\" --workers 1"]
