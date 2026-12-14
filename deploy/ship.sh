#!/usr/bin/env bash
# Copy the committed code, the root .env and keys/ to the server, then build and restart.
# Usage from the repo root (Git Bash, macOS or Linux):  bash deploy/ship.sh ubuntu@<server-ip> [<public-hostname>]
# With a hostname it runs the one-time setup; without one it only updates and restarts.
set -euo pipefail
TARGET="${1:?usage: ship.sh user@host [public-hostname]}"
HOSTNAME_ARG="${2:-}"
DIR=airlock

git diff --quiet HEAD -- apps packages deploy || echo "note: uncommitted changes are not shipped (git archive HEAD)"
git archive --format=tar HEAD | ssh "$TARGET" "mkdir -p $DIR && tar -x -C $DIR"
scp -q .env "$TARGET:$DIR/.env"
ssh "$TARGET" "mkdir -p $DIR/keys && chmod 700 $DIR/keys"
scp -q keys/agent.json keys/crank.json "$TARGET:$DIR/keys/"
ssh "$TARGET" "chmod 600 $DIR/.env $DIR/keys/*.json"

if [ -n "$HOSTNAME_ARG" ]; then
  ssh -t "$TARGET" "cd $DIR && sudo bash deploy/setup.sh '$HOSTNAME_ARG'"
else
  ssh "$TARGET" "cd $DIR && corepack pnpm install --frozen-lockfile --filter @airlock/worker... --filter @airlock/bot... && corepack pnpm --filter @airlock/shared --filter @airlock/worker --filter @airlock/bot build && sudo systemctl restart airlock-worker airlock-bot"
fi
echo "Shipped to $TARGET"
