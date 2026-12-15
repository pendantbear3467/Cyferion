FROM python:3.12-slim
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt && useradd --uid 10001 --create-home terra && mkdir /data && chown terra:terra /data
COPY app.py devices.py repositories.py dashboard.html ./
USER terra
ENV TERRA_DB=/data/terra.db PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
EXPOSE 8765
CMD ["python","-m","uvicorn","app:app","--host","0.0.0.0","--port","8765"]
