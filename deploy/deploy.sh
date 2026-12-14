#!/bin/bash
# Run FROM YOUR COMPUTER (project root): ./deploy/deploy.sh
# Copies the current code to the server (no node_modules, no .env files) and builds it there.
set -euo pipefail
SERVER="${DEPLOY_SERVER:-root@191.215.50.176}"
cd "$(dirname "$0")/.."

git ls-files -co --exclude-standard \
  | grep -E '^(backend|frontend|deploy)/' \
  | grep -vE '(^|/)\.env($|\.)|node_modules/|/dist/|firebase-service-account|\.tmp_' > /tmp/unnati-deploy-files.txt

echo "==> Copying $(wc -l < /tmp/unnati-deploy-files.txt | tr -d ' ') files to $SERVER"
rsync -az --files-from=/tmp/unnati-deploy-files.txt ./ "$SERVER:/root/unnati/"

echo "==> Building on the server"
ssh "$SERVER" "bash /root/unnati/deploy/server-deploy.sh"
