# Deploying Airlock

The worker and the bot now run on Cloudflare, which needs no server: see [cloudflare.md](cloudflare.md). The rest of this page describes the alternative, an always-on Linux server, and the Vercel part (which applies to both).

Two parts, two places:

| Part | Where | Why |
|---|---|---|
| `apps/web` | Vercel | Static and server-rendered pages, the private RPC proxy `/api/rpc` |
| `apps/worker` + `apps/bot` | Any always-on Linux server (we use Oracle Cloud Always Free) | The listener, the crank (every 60 s), the live agent log and SQLite need a process that never sleeps and a disk |

## Keeping it free

Everything below fits free plans, as long as you keep to these rules:

- **Oracle Cloud:** never press *Upgrade* to Pay As You Go. A Free Trial or Always Free account is not charged; when the trial credits end, paid resources stop instead of billing you. Use only shapes marked *Always Free-eligible* (`VM.Standard.A1.Flex` up to 4 OCPU / 24 GB in total, or `VM.Standard.E2.1.Micro`), one boot volume of the default size (Always Free covers 200 GB of block storage) and an ephemeral public IP. Do not add a load balancer, a reserved IP beyond the free one, or extra block volumes.
- **Vercel:** the Hobby plan is free and has no card on file; it stops serving past its limits rather than charging.
- **Caddy, Let's Encrypt, sslip.io, GitHub:** free.
- **OpenRouter is the one real cost.** It bills tokens against prepaid credits, and the default model in `.env.example` is a paid one, called up to about 20 times per transfer. A public app means strangers can trigger investigations. To stay at zero: leave `OPENROUTER_API_KEY` empty (the agent then runs its fixed plan, and the rules decide exactly the same way), or pick a model whose id ends in `:free`, and keep auto top-up off.
- **CoinGecko and the RPC provider:** use the keys you already have; they have monthly quotas, not surprise bills, unless you upgrade them.

## 1. Server (worker and bot)

### Create the machine (Oracle Cloud)

- **Image:** Canonical Ubuntu 24.04.
- **Shape:** `VM.Standard.A1.Flex` (ARM, 1 OCPU / 6 GB is plenty). Frankfurt often reports *Out of capacity* for A1 in every availability domain; retry later, or use the always-free `VM.Standard.E2.1.Micro` (1 GB RAM is enough for the worker and the bot, `setup.sh` adds swap).
- **Network:** create a new VCN with a public subnet. If "Assign public IPv4" is greyed out in the wizard, add one after creation: *Instance → Attached VNICs → IPv4 addresses → Edit → Ephemeral public IP*.
- **SSH:** paste your public key (`~/.ssh/id_ed25519.pub`).
- **Ingress:** in the subnet's security list add TCP 80 and 443 from `0.0.0.0/0`. `setup.sh` opens the same ports in the machine's own iptables (Oracle images block them by default).

### Pick a hostname

The web app is HTTPS, so the browser only talks to an HTTPS worker. Without a domain use `<ip-with-dashes>.sslip.io` (for `141.144.1.2` → `141-144-1-2.sslip.io`); Caddy gets a Let's Encrypt certificate for it on its own.

### Server `.env`

Start from `.env.example`, then for production set at least:

```bash
SOLANA_CLUSTER=devnet
RPC_URL=...                    # private devnet RPC
DATA_RPC_URL=...               # private mainnet RPC for data checks
COINGECKO_API_KEY=...
OPENROUTER_API_KEY=...         # optional
TELEGRAM_BOT_TOKEN=...         # optional
TELEGRAM_BOT_USERNAME=airlock_transfers_bot
INTERNAL_SECRET=<long random string>       # openssl rand -hex 32
WEB_APP_URL=https://<your-app>.vercel.app  # Telegram buttons only work with a public https URL
ALLOWED_ORIGINS=https://<your-app>.vercel.app
```

`keys/agent.json` and `keys/crank.json` are the agent's and the crank's Solana keypairs. The crank pays fees and the test faucet, so keep a little devnet SOL on it.

### Ship it

From the repo root on your computer (commits only; uncommitted changes are not sent):

```bash
bash deploy/ship.sh ubuntu@<server-ip> <hostname>   # first time: installs Node 24, pnpm, Caddy, services
bash deploy/ship.sh ubuntu@<server-ip>              # later: update and restart
```

Check: `curl https://<hostname>/health`. Logs: `ssh ubuntu@<server-ip> journalctl -u airlock-worker -f` (and `airlock-bot`).

## 2. Web app (Vercel)

1. Import the GitHub repo in Vercel, set **Root Directory** to `apps/web`. `apps/web/vercel.json` runs the evidence check and offline tests before the build.
2. Environment variables (Production):

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_SOLANA_CLUSTER` | `devnet` |
| `NEXT_PUBLIC_RPC_URL` | `/api/rpc` |
| `RPC_PROXY_TARGET` | private devnet RPC URL with its key (server-only, never `NEXT_PUBLIC_`) |
| `NEXT_PUBLIC_WORKER_URL` | `https://<hostname>` from step 1 |
| `NEXT_PUBLIC_TELEGRAM_BOT` | `airlock_transfers_bot` |

3. Deploy. Then put the Vercel URL into `WEB_APP_URL` and `ALLOWED_ORIGINS` on the server and run `bash deploy/ship.sh ubuntu@<server-ip>` again.

## Files

| File | |
|---|---|
| `setup.sh` | One-time server setup: Node 24, pnpm, Caddy, swap, firewall, build, systemd services |
| `ship.sh` | Copies the code, `.env` and keys from your computer and restarts |
| `airlock-worker.service`, `airlock-bot.service` | systemd units, restart on failure and on boot |
| `Caddyfile` | HTTPS reverse proxy to the worker, keeps the live log (SSE) streaming |
