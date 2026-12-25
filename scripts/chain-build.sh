#!/usr/bin/env bash
# Build the Anchor program inside WSL (Linux FS for speed) and copy artifacts back into the repo.
# usage: bash scripts/chain-build.sh [devnet|mainnet]
set -euo pipefail
export PATH=$HOME/.local/bin:$HOME/.cargo/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH
FLAVOR="${1:-devnet}"
REPO="${REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
WORK="$HOME/airlock-chain"
mkdir -p "$WORK"
rsync -a --delete --exclude target --exclude .anchor "$REPO/chain/" "$WORK/"
mkdir -p "$WORK/target/deploy"
cp "$HOME/airlock-keys/program-lanes.json" "$WORK/target/deploy/airlock-keypair.json"
cd "$WORK"
if [ "$FLAVOR" = "devnet" ]; then
  anchor build -- --features devnet
else
  anchor build
fi
mkdir -p "$REPO/chain/artifacts"
cp target/deploy/airlock.so "$REPO/chain/artifacts/airlock-$FLAVOR.so"
cp target/idl/airlock.json "$REPO/chain/artifacts/airlock.idl.json"
[ -f target/types/airlock.ts ] && cp target/types/airlock.ts "$REPO/chain/artifacts/airlock.types.ts" || true
echo "BUILD OK ($FLAVOR)"
