#!/usr/bin/env bash
# Local validator in WSL with the devnet-flavoured Airlock program preloaded.
export PATH=$HOME/.local/bin:$HOME/.local/share/solana/install/active_release/bin:$PATH
REPO="${REPO:-$(cd "$(dirname "$0")/.." && pwd)}"
cp "$REPO/chain/artifacts/airlock-devnet.so" /tmp/airlock.so
cd /tmp && solana-test-validator --reset --quiet --ledger /tmp/airlock-ledger \
  --bpf-program toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3 /tmp/airlock.so
