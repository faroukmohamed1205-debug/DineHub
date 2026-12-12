FROM python:3.13-slim
WORKDIR /app
COPY requirements.txt .
RUN --mount=type=secret,id=pip_ca \
    if [ -f /run/secrets/pip_ca ]; then export PIP_CERT=/run/secrets/pip_ca; fi; \
    pip install --no-cache-dir -r requirements.txt
RUN useradd --system dinehub
COPY --chown=dinehub:dinehub . /app/backend
USER dinehub
ENV PYTHONDONTWRITEBYTECODE=1
CMD ["uvicorn", "backend.main:app", "--host", "0.0.0.0", "--port", "3000", "--ws", "websockets", "--ws-ping-interval", "30", "--ws-ping-timeout", "10", "--ws-max-size", "16384"]
