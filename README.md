<p align="center">
  <img src="docs/images/icon.png" width="80" height="80" alt="Airlock">
</p>

<h1 align="center">Airlock</h1>

<p align="center">
  <b>English</b> ·
  <a href="README.pl.md">Polski</a>
</p>

<p align="center">
  <b>You hit send. Airlock checks who gets paid.</b><br>
  A Solana program holds your SOL, USDC or other SPL token for a window you choose. An agent checks the recipient’s wallet history with CoinGecko. You can cancel until delivery.
</p>

<p align="center">
  <a href="https://airlock-app.vercel.app/"><b>Try the wallet-free demo</b></a> ·
  <a href="#how-coingecko-api-is-used"><b>CoinGecko data</b></a> ·
  <a href="#how-solana-is-used"><b>Solana program</b></a> ·
  <a href="#how-the-agent-decides"><b>Decision rules</b></a> ·
  <a href="#run-it-locally"><b>Run it</b></a> ·
  <a href="#what-it-did-on-devnet"><b>Results</b></a>
</p>

<p align="center">
  <sub>The live app at <a href="https://airlock-app.vercel.app/app">airlock-app.vercel.app/app</a> runs on Solana devnet with a test wallet, a test-USDC faucet (rate-limited) and the real agent. The agent, the crank and the Telegram bot run on Cloudflare Workers (see <a href="deploy/cloudflare.md">deploy/cloudflare.md</a>), so nothing depends on the author's computer. The recorded runs are in <a href="#what-it-did-on-devnet">Results</a>.</sub>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/solana-devnet-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Solana devnet">
  <a href="https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral"><img src="https://img.shields.io/badge/data-CoinGecko%20API-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Data: CoinGecko API"></a>
  <img src="https://img.shields.io/badge/anchor-1.2-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Anchor 1.2">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="License: MIT"></a>
</p>

<p align="center">
  <img src="docs/images/demo.webp" alt="A real devnet send in the app: limits, sending 25 USDC, the agent checking the recipient, delivery after one minute, a cancel, and the proof on Solana." width="100%">
</p>

In a devnet test, a wallet with 99 days of history qualified for delivery in **1 minute instead of 20**. A new address kept the full 20-minute window. An empty history gave the agent no reason to rush.

## What it looks like

<table>
  <tr>
    <td width="50%"><img src="docs/images/landing.webp" alt="The landing and the wallet balance on a phone"></td>
    <td width="50%"><img src="docs/images/limits.webp" alt="Choosing how long a send to someone new waits, and the review before signing"></td>
  </tr>
  <tr>
    <td><b>Landing.</b> One wallet, one balance, nothing to learn first.</td>
    <td><b>Your limits, on-chain.</b> The shortest and longest wait are written to Solana once, for this wallet only.</td>
  </tr>
  <tr>
    <td><img src="docs/images/transfer.webp" alt="Two transfers: one delivered after a minute, one cancelled by the sender"></td>
    <td><img src="docs/images/transfer-open.webp" alt="Why this time: six passed checks with CoinGecko figures, and the two Solana transactions with Solscan links"></td>
  </tr>
  <tr>
    <td><b>Every transfer explains itself.</b> Delivered after a minute, or cancelled by you: status, time line and one-line answers you can open.</td>
    <td><b>Why this time.</b> The checks behind the decision, with CoinGecko figures, and each step as a public Solana transaction.</td>
  </tr>
</table>

The recipient gets a public status page (no wallet needed) that says when the money arrives. The app runs on desktop, on mobile and as a Telegram Mini App, in English and Polish.

## What it did on devnet

Real runs, test money, real data. The program is deployed on devnet; the recipients are real mainnet addresses, so the agent reads their real CoinGecko history.

| Recipient | CoinGecko calls | What happened |
|---|---|---|
| Wallet with 99 days of history, 2 returning payers | 20 (+16 RPC) | All six "ordinary" checks passed. Wait cut from 20 minutes to the 1-minute floor, evidence hash written in a Memo, crank released it. |
| Public exchange hot wallet, long history | 7 (+13 RPC) | Arrives early, released by the crank. |
| Brand-new empty address | 6 (+3 RPC) | Full protection time: no history is not good history. |
| Busy address, many small inflows swept on to two wallets | 20 (budget used) | Held for the full time. The model followed the money two hops on its own and named the pattern "flow-through account". |
| Same wallet, sender pressed **Cancel** | — | 12 USDC back in Airlock in one signature, "Cancelled by the sender" in the log. |
| A 5 USDC test send with Telegram linked | — | Arrived early; the chat got the agent's decision, then "delivered", a minute apart. |

Every decision has an evidence file. Its SHA-256 is on-chain, in the pending account and in a Memo, so anyone can download the file, hash it and compare.

## How it works

The whole flow, from connecting a wallet to the money arriving or coming back:

```mermaid
flowchart TD
  A([Connect a wallet]) --> B["Set your limits once<br/>shortest and longest wait<br/><code>init_vault</code>"]
  B --> C["Send: SOL or a token, recipient,<br/>person or business"]
  C --> D["One signature: top-up + <code>create_pending</code><br/>the money waits in a Solana PDA"]
  D --> R(["Recipient gets a public page:<br/>when it arrives"])
  D --> E{{"Agent checks the recipient<br/>up to 20 CoinGecko calls"}}
  E -->|"ordinary history (gate S)"| F["Wait cut to your floor<br/><code>shorten</code>"]
  E -->|"looks like a shop or freelancer"| HF["Wait cut in half<br/><code>shorten</code>"]
  E -->|"data missing or stale (gate D)<br/>or anything else"| H["Full wait"]
  E -->|"mule pattern, sent to a person (gate R1)"| P["Held, checked again<br/>10+ min later"]
  P -->|"still a mule"| G["Returned to you<br/><code>refund</code>"]
  P -->|"not any more"| H
  H -. "re-checked while it waits" .-> E
  F & HF & H --> I["Timer ends: the crank calls <code>release</code>"]
  I --> J([In the recipient's wallet])
  D -. "you press Cancel, any time before release" .-> K([Back in your Airlock account])
  G --> K
```

**Who does what.** The use cases of each actor: you, the recipient, the AI agent, the crank that releases on time, CoinGecko and Telegram.

<p align="center"><img src="docs/images/use-cases.svg" alt="UML use-case diagram: the sender connects a wallet, sets limits, sends, tracks, cancels, picks the AI model and links Telegram; the AI agent checks the recipient (including reading wallet history from CoinGecko), can shorten the wait or return the money, and writes an evidence hash; the crank releases when time is up; the recipient sees the status page." width="100%"></p>

| | A normal transfer | With Airlock |
|---|---|---|
| **You press send** | The money is gone | It waits in a Solana program (PDA) |
| **Recipient looks ordinary** | — | The agent cuts the wait, never below your floor |
| **Recipient looks like a mule** | Lost | The agent returns it to you (only for sends to a person) |
| **Data is missing or stale** | — | Nothing is shortened, nothing is returned: full wait |
| **You change your mind** | Too late | Cancel with one tap until it arrives |

One signature does everything: the app tops up your Airlock account from your wallet with exactly what is missing and creates the protected send in the same transaction.

**What you can send.** SOL and any classic SPL token (USDC, USDT, JUP, BONK, a token nobody listed…). SOL waits as wrapped SOL and arrives in the recipient's wallet as plain SOL. Token-2022 mints are refused on-chain: a permanent delegate, transfer hook, transfer fee or required memo could take money out of the escrow or block its return. The amount stays the same in tokens while it waits; for anything that is not a dollar coin, the dollar value can move, and the app says so before you sign.

## How CoinGecko API is used

CoinGecko data is the core signal: it decides every wait and every refund. Solana RPC only maps token accounts to owners, checks that CoinGecko is not behind the chain, and bounds an address's age. **RPC can veto an action, never trigger one.**

For each send the agent investigates the recipient with a budget of at most 20 CoinGecko calls (6 for an hourly re-check):

| Endpoint | What the agent learns |
|---|---|
| `GET /onchain/networks/solana/wallets/{address}/transfers` (`direction`, `from`/`to`, `cursor`, `per_page=300`) | How many *different* owners paid the recipient in 24 h and how many for the first time; how fast each inflow was swept out and to where; 30-day windows back for age and rhythm; continuity with a known contact. |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Does the recipient keep a balance? Is the address it sweeps to exchange-sized (then: never auto-refund)? |
| `GET /onchain/networks/solana/wallets/{address}/trades` | Immediate USDC→SOL swaps after inflows. |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | USD value of non-stablecoin outflows. |
| `GET /key` | Credit accounting per investigation. |

Every call is logged with its URL (without the key), parameters, time, HTTP status and the SHA-256 of the response body. The log, the computed metrics and the decision form the **evidence JSON** whose hash goes on-chain. Each step shows live in the app, under **Powered by CoinGecko API**.

Code: [`apps/worker/src/sources.ts`](apps/worker/src/sources.ts) (client, budget, retries, call log), [`apps/worker/src/investigator.ts`](apps/worker/src/investigator.ts) (tools and minimum plan).

## How Solana is used

An Anchor program, [`chain/programs/airlock/src/lib.rs`](chain/programs/airlock/src/lib.rs), devnet id [`toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3`](https://solscan.io/account/toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3?cluster=devnet), holds each protected send in a PDA:

| Instruction | Who | What it can do |
|---|---|---|
| `init_vault(floor, max, agent, guard)` | owner | One Airlock account per wallet, with the shortest and longest wait. |
| `create_pending(amount, kind)` | owner | Moves the send into a pending account. `kind` is person or business. |
| `shorten(new_ts, evidence_hash)` | agent | Never earlier than the owner's floor. |
| `extend(new_ts, evidence_hash)` | agent | Never later than the owner's max. |
| `refund(evidence_hash)` | owner, or agent | Owner any time before release. Agent only for sends to a person, and only back to the owner's account. |
| `release()` | anyone | After `release_ts`, only to the recipient's token account. The worker's crank calls it every 60 s. |
| `revoke_agent` / `revoke_guard` | owner | Switch the agent or the Telegram cancel key off at any time. |

SOL (as wrapped SOL) and classic SPL token mints are accepted; Token-2022 mints are refused with `UnsupportedToken`. Withdrawals to yourself always wait the full maximum (scammers say "withdraw to yourself first"). Each agent decision carries a Memo `airlock:v1:<pending>:<action>:<evidence hash>`.

## How the agent decides

The LLM runs the investigation: which CoinGecko calls to make, how deep, whether to follow the money to a second hop. Code runs a mandatory minimum set of calls and enforces the budget. **The decision itself is computed by deterministic, published rules in [`packages/shared/src/gates.ts`](packages/shared/src/gates.ts). No model can bypass them.**

- **Gate D, complete data.** All calls succeeded, pagination finished, CoinGecko not behind RPC, balances fresh. Otherwise: no shortening, no refund, and an earlier shortening goes back to the maximum.
- **Gate S, arrive at the floor.** At least 90 days old, ordinary behaviour (outflows to several addresses with a balance kept, returning payers, or activity on several days), no burst of first-time payers in 7 days, no sudden change of rhythm.
- **Gate R1, automatic return.** All of these, in two evaluations at least 10 minutes apart: declared a person (also enforced on-chain); under 14 days old; at least 5 distinct payers in 24 h, 80% of them first-time; at least 90% of each inflow swept out with a median under 30 minutes; balance under $20; sweeps to at most 2 addresses, none exchange-sized; the destination forwards the money too or is fed by other fresh addresses.
- **Missing or stale data never shortens and never refunds.** It means the maximum wait.

The LLM writes at most one sentence of explanation. Any number in it that is not among the computed metrics is rejected and replaced by a template. Models run through [OpenRouter](https://openrouter.ai); each wallet can pick its own model and bring its own key in **Limits**, signed by the wallet. Without any key the agent runs the fixed plan and the rules decide exactly the same way.

## Telegram

[@airlock_transfers_bot](https://t.me/airlock_transfers_bot) sends the agent's decision and the outcome of every send, with a button that opens the transfer to cancel it. Link a chat from **Limits → Link Telegram**. The bot never signs anything. It runs as a webhook in the Cloudflare worker.

## Run it locally

Requires Node 22+ (tested on 26) and pnpm 11. For a local chain: Linux or WSL with the Solana CLI (Agave) and Anchor 1.2. Devnet needs neither.

```bash
git clone https://github.com/ptakkakh/airlock && cd airlock
pnpm install
cp .env.example .env              # every key is optional for a first run
pnpm build
```

```bash
pnpm dev:worker                   # agent, listener, crank, API on :8790
pnpm dev:web                      # app on http://localhost:3000
pnpm dev:bot                      # optional, needs TELEGRAM_BOT_TOKEN
```

On a test cluster the wallet list includes a test wallet, and **Get test USDC** calls the worker's faucet (a little SOL and 100 test USDC). On start the worker prints what is on and what is degraded: CoinGecko key, OpenRouter key, agent key, Telegram.

<details>
<summary><b>Local validator instead of devnet</b></summary>

```bash
bash scripts/local-validator.sh   # validator with the program preloaded (Linux/WSL)
mkdir -p keys
solana-keygen new --no-bip39-passphrase -o keys/agent.json
solana-keygen new --no-bip39-passphrase -o keys/crank.json
solana-keygen new --no-bip39-passphrase -o keys/test-mint.json
SOLANA_CLUSTER=localnet pnpm dev:worker
NEXT_PUBLIC_SOLANA_CLUSTER=localnet pnpm dev:web
```
</details>

### Tests

```bash
pnpm -r typecheck
pnpm verify:evidence  # check local decision files against their SHA-256 filenames
pnpm --filter @airlock/shared test            # gates and metrics on fixtures
pnpm --filter @airlock/worker test            # budget, degraded data never refunds, R1 needs two evaluations, API contract
pnpm --filter @airlock/bot test               # messages, buttons, deep links
pnpm --filter @airlock/chain-tests test:chain # program invariants against a local validator
```

### Environment

See [`.env.example`](.env.example). The important ones:

| Variable | Meaning |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko Pro key (Analyst or higher for the on-chain wallet endpoints). Without it every investigation is incomplete and every send waits its maximum. |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Server default for the agent's model. Wallets can override both. |
| `SOLANA_CLUSTER`, `RPC_URL`, `DATA_RPC_URL` | `localnet`, `devnet` or `mainnet-beta`; use a private RPC for data checks. |
| `RPC_PROXY_TARGET` (web) | Private RPC the web app's `/api/rpc` forwards to, so the key never reaches the browser. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Enables the bot and the "Link Telegram" button. |

## Limitations

- A fresh address used once and silent until release is invisible to data. Only time (the maximum wait), contact continuity and one-tap cancel protect.
- Scams paid into an exchange deposit address are recognised as an exchange account and never auto-refunded.
- No Token-2022 tokens and no NFTs. While a send waits, its value in dollars moves with the token's price (except for dollar coins).
- Thresholds are starting values, not calibrated on labelled fraud data. The rules are public, so a careful scammer can avoid an automatic return (keep a balance, sweep slowly). The hold, the explanation and cancel remain.
- No labels such as "scam" are ever written on-chain, only a decision and an evidence hash.
- Devnet only for now; the program's upgrade authority is held by the team for the hackathon.

## Repository

| Path | |
|---|---|
| `chain/` | Anchor program and its integration tests |
| `packages/shared/` | Types, program client, metrics, gates D/S/R1, evidence hashing, copy |
| `apps/worker/` | The agent: CoinGecko investigator, OpenRouter model, gates, signer, listener, crank, REST and SSE. Runs on Node or as a Cloudflare Durable Object (`src/cf/`) |
| `apps/web/` | Next.js app: desktop, mobile, Telegram Mini App |
| `apps/bot/` | Telegram bot |
| `evidence/` | Evidence files of real decisions, and the CoinGecko hour-one measurements |
| `scripts/` | Local validator and program build |
| `deploy/` | Cloudflare setup for the worker and bot: [deploy/cloudflare.md](deploy/cloudflare.md). Server setup (systemd, Caddy, HTTPS) and the Vercel guide: [deploy/README.md](deploy/README.md) |

## License

[MIT](LICENSE). Data: [Powered by CoinGecko API](https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral). Airlock is not affiliated with CoinGecko.
