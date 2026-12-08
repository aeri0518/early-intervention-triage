#!/usr/bin/env bash
# Deploy the NY IDEA Part C Multi-Agent Case Manager (`adk web` + CORS Runner API) to Cloud Run.
#
# Usage:
#   bash scripts/deploy_cloud_run.sh
#
# Reads non-empty settings from git-ignored `.env` if present without printing secrets.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"

if [[ -f "${REPO_ROOT}/.env" ]]; then
  set -a
  # shellcheck disable=SC1091
  source "${REPO_ROOT}/.env"
  set +a
fi

PROJECT_ID="${GOOGLE_CLOUD_PROJECT:-qwiklabs-gcp-00-9fde050126b1}"
REGION="${GOOGLE_CLOUD_LOCATION:-us-central1}"
SERVICE_NAME="${A4I_CLOUD_RUN_SERVICE:-ei-triage-case-manager}"
FAST_MODEL="${A4I_FAST_MODEL:-gemini-2.5-flash}"
REASONING_MODEL="${A4I_REASONING_MODEL:-gemini-2.5-pro}"
DATASET="${A4I_DATASET:-a4i_early_intervention}"
BQ_LOC="${A4I_LOCATION:-US}"
GRAPH_NAME="${A4I_GRAPH_NAME:-ReferralGraph}"

ENV_PAIRS=(
  "GOOGLE_CLOUD_PROJECT=${PROJECT_ID}"
  "GOOGLE_CLOUD_LOCATION=${REGION}"
  "GOOGLE_GENAI_USE_VERTEXAI=TRUE"
  "A4I_DATASET=${DATASET}"
  "A4I_LOCATION=${BQ_LOC}"
  "A4I_GRAPH_NAME=${GRAPH_NAME}"
  "A4I_STATE=NY"
  "A4I_FAST_MODEL=${FAST_MODEL}"
  "A4I_REASONING_MODEL=${REASONING_MODEL}"
)

if [[ -n "${GOOGLE_MAPS_API_KEY:-}" ]]; then
  ENV_PAIRS+=("GOOGLE_MAPS_API_KEY=${GOOGLE_MAPS_API_KEY}")
  echo "  [env] GOOGLE_MAPS_API_KEY detected in environment/.env (will be injected securely)"
else
  echo "  [env] WARNING: GOOGLE_MAPS_API_KEY is unset; Maps MCP will fall back to geodesic estimates"
fi

IFS=',' ENV_ARG="${ENV_PAIRS[*]}"
unset IFS

echo "Deploying ${SERVICE_NAME} to Cloud Run (${PROJECT_ID} / ${REGION})..."
gcloud run deploy "${SERVICE_NAME}" \
  --source="${REPO_ROOT}" \
  --project="${PROJECT_ID}" \
  --region="${REGION}" \
  --allow-unauthenticated \
  --min-instances=1 \
  --max-instances=4 \
  --cpu=2 \
  --memory=2Gi \
  --timeout=300 \
  --set-env-vars="${ENV_ARG}" \
  --quiet

echo "Deployment complete. Open the Service URL above for 'adk web', or '/docs' for the Frontend OpenAPI spec."
