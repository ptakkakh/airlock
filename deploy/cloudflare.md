# Running the agent on Cloudflare

The worker (API, agent, crank) and the Telegram bot run on Cloudflare Workers, so nothing has to stay on a laptop or a server. It fits the Workers **Free** plan.

## How it is built

- `apps/worker/src/cf/index.ts` is the entry. One Durable Object (`Tower`, SQL storage) owns all state and serves the API, including the live agent log (SSE).
- An investigation makes about 15 to 40 outgoing requests, and the Free plan allows 50 per invocation. `apps/worker/src/runtime.ts` counts them and keeps a journal of every response. When the budget of one invocation runs out the run is suspended, an alarm starts a new invocation, and the run is replayed from the journal (no repeated requests) and continues. Clocks are frozen per run, so replays are deterministic.
- A cron trigger (every minute) runs the crank: release of due transfers, chain reconciliation and hourly re-checks.
- Telegram uses a webhook (`/telegram/webhook`, checked with a secret token) handled by the same worker with grammY. The bot never signs anything.
- The Node worker (`pnpm dev:worker`) and the Node bot (`pnpm dev:bot`) still work locally. Run only one backend per cluster: two workers acting on the same transfers would race.

## Deploy

```bash
cd apps/worker
npx wrangler@4 login
npx wrangler@4 deploy                         # creates the worker and the Durable Object, cron included
cd ../..
node scripts/cf-setup.mjs secrets             # uploads the secrets below from your local .env and keys/ (values are never printed)
node scripts/cf-setup.mjs webhook https://<name>.<account>.workers.dev   # Telegram webhook, bot commands
```

Secrets (names): `COINGECKO_API_KEY`, `OPENROUTER_API_KEY` (optional), `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `RPC_URL`, `DATA_RPC_URL`, `INTERNAL_SECRET`, `SETTINGS_SECRET`, `AGENT_KEYPAIR_JSON`, `CRANK_KEYPAIR_JSON`. Plain variables (cluster, program, allowed origin) are in `apps/worker/wrangler.toml`. Local runs with `wrangler dev` read `apps/worker/.dev.vars` (`node scripts/cf-setup.mjs dev-vars`, gitignored).

Then set `NEXT_PUBLIC_WORKER_URL` to the worker URL in the web project and redeploy it (`NEXT_PUBLIC_*` values are compiled in).

## Check

```bash
curl https://<worker>/health                        # "runtime":"cloudflare", agentKey/crankKey true
curl -i -X POST https://<worker>/internal/import    # 403 without the secret
curl -i -H "Origin: https://evil.example" https://<worker>/flights   # no Access-Control-Allow-Origin header
```

`scripts/cf-setup.mjs import <url> [db]` copies history (evidence, flights, Telegram links) from a Node worker's SQLite file.
