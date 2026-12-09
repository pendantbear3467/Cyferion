FROM python:3.12-alpine@sha256:c5ba3deef00c7758561a0f03c26f44f10589263d40e732b8748e0d1f38f6dd89
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements.txt \
    && addgroup -S cyferion && adduser -S -G cyferion cyferion
COPY --chown=cyferion:cyferion server.py ./
ENV PYTHONUNBUFFERED=1
ENV PYTHONDONTWRITEBYTECODE=1
USER cyferion
EXPOSE 6789
CMD ["python", "server.py"]
