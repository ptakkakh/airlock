#!/usr/bin/env bash
# One-time setup of the worker and the Telegram bot on an Ubuntu 24.04 server (x86 or ARM).
# Usage on the server, from the repo root:  sudo bash deploy/setup.sh <public-hostname>
set -euo pipefail
HOST="${1:?usage: setup.sh <public-hostname>}"
APP_DIR="$(cd "$(dirname "$0")/.." && pwd)"
APP_USER="${SUDO_USER:-ubuntu}"

# Swap, so builds also fit on a 1 GB machine
if [ ! -f /swapfile ] && [ "$(free -m | awk '/Mem:/{print $2}')" -lt 3000 ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# Node 24 and pnpm
if ! node -v 2>/dev/null | grep -q '^v2[4-9]'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
corepack enable
# Caddy for HTTPS
if ! command -v caddy >/dev/null; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update && apt-get install -y caddy
fi

# Oracle images block everything but SSH in iptables: open 80 and 443.
for p in 80 443; do
  iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport "$p" -j ACCEPT
done
command -v netfilter-persistent >/dev/null && netfilter-persistent save || true

# Build
sudo -u "$APP_USER" bash -lc "cd '$APP_DIR' && corepack pnpm install --frozen-lockfile --filter @airlock/worker... --filter @airlock/bot... && corepack pnpm --filter @airlock/shared --filter @airlock/worker --filter @airlock/bot build"

# Services
for svc in worker bot; do
  sed -e "s#__DIR__#$APP_DIR#g" -e "s#__USER__#$APP_USER#g" "$APP_DIR/deploy/airlock-$svc.service" > "/etc/systemd/system/airlock-$svc.service"
done
sed "s#__HOST__#$HOST#g" "$APP_DIR/deploy/Caddyfile" > /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now airlock-worker airlock-bot
systemctl restart caddy
echo "Done: https://$HOST/health"
