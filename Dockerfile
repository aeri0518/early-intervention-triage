FROM python:3.12-slim

WORKDIR /app
COPY requirements-network-audit.txt .
RUN pip install --no-cache-dir -r requirements-network-audit.txt
COPY agent/ agent/
ENV AUDIT_BACKEND=bigquery PORT=8080
CMD exec uvicorn agent.network_audit.server:app --host 0.0.0.0 --port ${PORT}

# ENV PYTHONDONTWRITEBYTECODE=1 \
#     PYTHONUNBUFFERED=1 \
#     PORT=8080

# WORKDIR /app

# # Install Python dependencies first for layer caching
# COPY requirements.txt /app/requirements.txt
# RUN pip install --no-cache-dir -r /app/requirements.txt

# # Copy agent code, deterministic NY cohort + starter data, and FastAPI/ADK Web server
# COPY agent /app/agent
# COPY data /app/data
# COPY server.py /app/server.py
# COPY README.md /app/README.md

# EXPOSE 8080

# CMD ["sh", "-c", "uvicorn server:app --host 0.0.0.0 --port ${PORT:-8080}"]
