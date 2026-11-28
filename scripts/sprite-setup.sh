#!/bin/sh
# Run INSIDE the Sprite, from the repo folder. Registers the app as a Sprite service that
# starts on boot, restarts on crash, and wakes on HTTP requests to the Sprite URL.
set -e
cd "$(dirname "$0")/.."
APP_DIR="$(pwd)"
: "${LLM_PROVIDER:=sprites-ollama}"
ENVS="PORT=8080,DATA_DIR=$APP_DIR/data,LLM_PROVIDER=$LLM_PROVIDER"
[ -n "$SPRITES_CONNECTION_ID" ] && ENVS="$ENVS,SPRITES_CONNECTION_ID=$SPRITES_CONNECTION_ID"
[ -n "$LLM_MODEL" ] && ENVS="$ENVS,LLM_MODEL=$(echo "$LLM_MODEL" | tr , ";")"
sprite-env services create table --cmd "$(command -v node)" --args "server.js" --dir "$APP_DIR" --env "$ENVS" --http-port 8080 --duration 8s
echo "Service 'table' created. Check: curl -s localhost:8080/api/health"
