FROM python:3.12-slim
WORKDIR /app
COPY requirements-network-audit.txt .
RUN pip install --no-cache-dir -r requirements-network-audit.txt
COPY agent/ agent/
ENV AUDIT_BACKEND=bigquery PORT=8080
CMD exec uvicorn agent.network_audit.server:app --host 0.0.0.0 --port ${PORT}
