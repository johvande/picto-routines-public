#!/usr/bin/env bash
# Stop the laptop staging stack. Add --volumes to delete Postgres, object storage and model data.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$ROOT/infra/docker/compose.staging.yml"
ENV_FILE="$ROOT/infra/docker/.env.staging"

DROP_VOLUMES=0
for arg in "$@"; do
  case "$arg" in
    --volumes) DROP_VOLUMES=1 ;;
    -h | --help)
      echo "Usage: scripts/staging-down.sh [--volumes]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $arg" >&2
      exit 2
      ;;
  esac
done

args=(--profile tunnel --profile models down --remove-orphans)
if [[ "$DROP_VOLUMES" -eq 1 ]]; then
  args+=(--volumes)
fi

if [[ -f "$ENV_FILE" ]]; then
  docker compose -f "$COMPOSE_FILE" --env-file "$ENV_FILE" "${args[@]}"
else
  docker compose -f "$COMPOSE_FILE" --env-file "$ROOT/infra/docker/.env.staging.example" "${args[@]}"
fi

if [[ "$DROP_VOLUMES" -eq 1 ]]; then
  echo "Staging containers and volumes removed. The next staging-up.sh starts from empty data."
else
  echo "Staging containers stopped. Data volumes kept. Pass --volumes to delete them."
fi
