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
  Your SOL or token waits in a Solana program while an agent checks the recipient’s wallet history.<br>
  You can cancel until it arrives.
</p>

<p align="center">
  <a href="https://airlock-app.vercel.app/"><b>Open the preview</b></a> ·
  <a href="#how-it-works"><b>How it works</b></a> ·
  <a href="#how-the-agent-decides"><b>Decision rules</b></a> ·
  <a href="#status"><b>Status</b></a> ·
  <a href="#run-it-locally"><b>Run it</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-devnet%20preview-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Status: devnet preview">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="License: MIT"></a>
</p>

<p align="center">
  <img src="docs/images/demo.webp" alt="A test transfer in the app: limits, sending 25 USDC, the agent checking the recipient, delivery after one minute, a cancel, and the proof on Solana." width="100%">
</p>

A normal crypto transfer is final the moment you sign it. Airlock adds the pause a bank would give you: a send to someone new waits, and how long depends on who is on the other side. An established wallet gets paid sooner. An empty or suspicious one waits the full time you chose.

- **Your wallet stays yours.** You keep using Phantom. Airlock protects the transfers you start in Airlock, and nothing else.
- **You see the check before you sign,** and the reasons behind every decision after.
- **You decide whom to trust.** Everyone you send to lands on your recipients list. Trust an address once a transfer has arrived there and later sends go straight away, up to a daily limit you choose. Block one and Airlock won't send to it. An address that imitates one you know stops you before you sign.
- **The agent cannot take the money.** The program lets it change the delivery time within your limits or return the money to you. It has no way to send it anywhere else.

> [!WARNING]
> Airlock is a preview on Solana devnet, with test money only. The program has not been audited. See [Status](#status).

## What it looks like

<table>
  <tr>
    <td width="50%"><img src="docs/images/onboarding.webp" alt="The first introduction screen: New wallet? Take a moment."></td>
    <td width="50%"><img src="docs/images/limits.webp" alt="Choosing how long a send to someone new waits, and the review before signing"></td>
  </tr>
  <tr>
    <td><b>A short introduction.</b> Connect a wallet and see what the wait is for.</td>
    <td><b>Your limits, on-chain.</b> The shortest and longest wait are written to Solana once, for this wallet only.</td>
  </tr>
  <tr>
    <td><img src="docs/images/transfer.webp" alt="Two transfers: one delivered after a minute, one cancelled by the sender"></td>
    <td><img src="docs/images/transfer-open.webp" alt="Why this time: six passed checks with their figures, and the two Solana transactions with Solscan links"></td>
  </tr>
  <tr>
    <td><b>Every transfer explains itself.</b> Delivered after a minute, or cancelled by you: status, time line and one-line answers you can open.</td>
    <td><b>Why this time.</b> The checks behind the decision, with their figures, and each step as a public Solana transaction.</td>
  </tr>
</table>

The recipient gets a public status page (no wallet needed) that says when the money arrives. The app runs on desktop and on mobile, in English and Polish; a Telegram bot sends the notifications.

## Test results

Runs from December 2026 with test money on devnet. The recipients are real mainnet addresses, so the agent read their real history, here from CoinGecko.

| Recipient | CoinGecko calls | What happened |
|---|---|---|
| Wallet with 99 days of history, 2 returning payers | 20 (+16 RPC) | All six "ordinary" checks passed. Wait cut from 20 minutes to the 1-minute floor, evidence hash written in a Memo, crank released it. |
| Public exchange hot wallet, long history | 7 (+13 RPC) | Arrives early, released by the crank. |
| Brand-new empty address | 6 (+3 RPC) | Full protection time: no history is not good history. |
| Busy address, many small inflows swept on to two wallets | 20 (budget used) | Held for the full time. The model followed the money two hops on its own and named the pattern "flow-through account". |
| Same wallet, sender pressed **Cancel** | — | 12 USDC back with one signature, "Cancelled by the sender" in the log. |
| A 5 USDC test send with Telegram linked | — | Arrived early; the chat got the agent's decision, then "delivered", a minute apart. |

Every decision has an evidence file. Its SHA-256 is on-chain, in the pending account and in a Memo, so anyone can download the file, hash it and compare.

## How it works

The whole flow, from connecting a wallet to the money arriving or coming back:

```mermaid
flowchart TD
  A([Connect a wallet]) --> B["Set your limits once<br/>shortest and longest wait<br/><code>init_vault</code>"]
  B --> C["Send: SOL or a token, recipient,<br/>person or business"]
  C --> D["Check shown, then one signature<br/><code>open_lane</code><br/>the money waits in a Solana PDA"]
  D --> R(["Recipient gets a public page:<br/>when it arrives"])
  D --> E{{"Agent checks the recipient<br/>within a fixed call budget"}}
  E -->|"ordinary history (gate S)"| F["Wait cut to your floor<br/><code>shorten</code>"]
  E -->|"looks like a shop or freelancer"| HF["Wait cut in half<br/><code>shorten</code>"]
  E -->|"data missing or stale (gate D)<br/>or anything else"| H["Full wait"]
  E -->|"mule pattern, sent to a person (gate R1)"| P["Held, checked again<br/>10+ min later"]
  P -->|"still a mule"| G["Returned to you<br/><code>refund</code>"]
  P -->|"not any more"| H
  H -. "re-checked while it waits" .-> E
  F & HF & H --> I["Timer ends: the crank calls <code>release</code>"]
  I --> J([In the recipient's wallet])
  D -. "you press Cancel, any time before release" .-> K([Back in your wallet])
  G --> K
```

**Who does what.** The use cases of each actor: you, the recipient, the AI agent, the crank that releases on time, the wallet data source and Telegram.

<p align="center"><img src="docs/images/use-cases.svg" alt="UML use-case diagram: the sender connects a wallet, sets limits, sends, tracks, cancels, picks the AI model and links Telegram; the AI agent checks the recipient (including reading wallet history), can shorten the wait or return the money, and writes an evidence hash; the crank releases when time is up; the recipient sees the status page." width="100%"></p>

| | A normal transfer | With Airlock |
|---|---|---|
| **You press send** | The money is gone | It waits in a Solana program (PDA) |
| **Recipient looks ordinary** | — | The agent cuts the wait, never below your floor |
| **Recipient looks like a mule** | Lost | The agent returns it to you (only for sends to a person) |
| **Data is missing or stale** | — | Nothing is shortened, nothing is returned: full wait |
| **You change your mind** | Too late | Cancel with one tap until it arrives |

One signature does everything: the money leaves your wallet and the protected send is created in the same transaction, so either it is protected or nothing moved. A cancelled or returned send goes straight back to your wallet.

**What you can send.** SOL and any classic SPL token (USDC, USDT, JUP, BONK, a token nobody listed…). SOL waits as wrapped SOL and arrives in the recipient's wallet as plain SOL. Token-2022 mints are refused on-chain: a permanent delegate, transfer hook, transfer fee or required memo could take money out of the escrow or block its return. The amount stays the same in tokens while it waits; for anything that is not a dollar coin, the dollar value can move, and the app says so before you sign.

## Where the data comes from

The recipient's wallet history decides every wait and every refund. The agent can read it from one of two sources, set with `DATA_SOURCE`:

| | Helius | CoinGecko |
|---|---|---|
| **Needs** | A Helius address in `DATA_RPC_URL` | `COINGECKO_API_KEY`, Analyst plan or higher |
| **Reads** | Transfers, balances and prices from indexed Solana data | Transfers, balances, trades and prices from the on-chain API |
| **Worthless-token spam** | Transfers under $0.50 are ignored | Not filtered: spam can make a wallet look more ordinary than it is |

With `DATA_SOURCE` empty, the agent uses CoinGecko when its key is set and Helius otherwise. The hosted preview uses Helius.

Whatever the source, a check has a fixed budget of calls (20 CoinGecko-sized calls per send, 6 for an hourly re-check). Solana RPC maps token accounts to owners, checks that the history is not behind the chain, and bounds an address's age. **RPC can veto an action, never trigger one.**

Every call is logged with its URL (without the key), parameters, time, HTTP status and the SHA-256 of the response body. The log, the computed metrics and the decision form the **evidence JSON** whose hash goes on-chain.

Code: [`investigator.ts`](apps/worker/src/investigator.ts) (tools and minimum plan), [`heliusSource.ts`](apps/worker/src/heliusSource.ts), [`sources.ts`](apps/worker/src/sources.ts) (CoinGecko client, budget, call log).

## How Solana is used

An Anchor program, [`chain/programs/airlock/src/lib.rs`](chain/programs/airlock/src/lib.rs), devnet id [`CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx`](https://solscan.io/account/CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx?cluster=devnet), holds each protected send in a PDA:

| Instruction | Who | What it can do |
|---|---|---|
| `init_vault(floor, max, agent, guard)` | owner | One Airlock account per wallet, with the shortest and longest wait. |
| `open_lane(kind)` | anyone | Turns money sent to a recipient's lane (an address derived from your account and the recipient) into a pending send. The app does both steps in one transaction. `kind` is person or business. |
| `create_pending(amount, kind)` | owner | The same from money already in the Airlock account. Also used for withdrawals to yourself. |
| `rescue_lane(kind)` | owner | Takes back tokens on a lane that cannot become a send, only to the owner's token account. |
| `shorten(new_ts, evidence_hash)` | agent | Never earlier than the owner's floor. |
| `extend(new_ts, evidence_hash)` | agent | Never later than the owner's max. |
| `refund(evidence_hash)` | owner, guard or agent | Any time before release, only ever back to the owner. The agent only for sends to a person. |
| `release()` | anyone | After `release_ts`, only to the recipient's token account. The worker's crank calls it every 60 s. |
| `revoke_agent` / `revoke_guard` | owner | Switch the agent or the Telegram cancel key off at any time. |

SOL (as wrapped SOL) and classic SPL token mints are accepted; Token-2022 mints are refused with `UnsupportedToken`. Withdrawals to yourself always wait the full maximum (scammers say "withdraw to yourself first"). Each agent decision carries a Memo `airlock:v1:<pending>:<action>:<evidence hash>`.

## How the agent decides

The LLM runs the investigation: which history to read, how deep, whether to follow the money to a second hop. Code runs a mandatory minimum set of calls and enforces the budget; with Helius that set runs first, so a failed extra call by the model cannot make the data incomplete. **The decision itself is computed by deterministic, published rules in [`packages/shared/src/gates.ts`](packages/shared/src/gates.ts). No model can bypass them.**

- **Gate D, complete data.** All calls succeeded, pagination finished, history not behind the chain, balances fresh. Otherwise: no shortening, no refund, and an earlier shortening goes back to the maximum.
- **Gate S, arrive at the floor.** At least 90 days old, ordinary behaviour (outflows to several addresses with a balance kept, returning payers, or activity on several days), no burst of first-time payers in 7 days, no sudden change of rhythm. When the whole history can be read (Helius), it must also clearly speak for an ordinary person who used the address in the last 90 days.
- **Warnings.** The whole life of the address is judged ([`signs.ts`](packages/shared/src/signs.ts)). Harm already done counts directly and nothing cancels it out: people robbed of several tokens at once, dust sent to strangers, a copied address. The rest is weighed by a small set of decision trees learned from 1,623 real addresses ([`model.ts`](packages/shared/src/model.ts)): who pays it and how often, who gets paid back, how long money stays, how the wallet is used. In tests on reported scammers it had never seen, it warned about 9 in 10. It is wrong about ordinary people too, most often about those who never trade tokens. A caution or a strong warning is shown before signing and in the notification. It rules out an early arrival, and it never returns money by itself. A wallet with no history gets no warning, only the full wait.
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

On a test cluster the wallet list includes a test wallet, and **Get test USDC** calls the worker's faucet (a little SOL and 100 test USDC). On start the worker prints what is on and what is degraded: data source, OpenRouter key, agent key, Telegram.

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
| `DATA_SOURCE` | `coingecko` or `helius`: where the recipient's history comes from. Empty: CoinGecko when its key is set, otherwise Helius. `helius` needs a Helius address in `DATA_RPC_URL`; on any other RPC every investigation is incomplete and every send waits its maximum. |
| `COINGECKO_API_KEY` | CoinGecko Pro key (Analyst or higher), only for the CoinGecko source. |
| `PROGRAM_ID`, `NEXT_PUBLIC_PROGRAM_ID` | The Airlock program the worker and the web app use. Empty: the one behind the hosted preview (see [Status](#status)). |
| `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Server default for the agent's model. Wallets can override both. |
| `SOLANA_CLUSTER`, `RPC_URL`, `DATA_RPC_URL` | `localnet`, `devnet` or `mainnet-beta`; use a private RPC for data checks. |
| `RPC_PROXY_TARGET` (web) | Private RPC the web app's `/api/rpc` forwards to, so the key never reaches the browser. |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` | Enables the bot and the "Link Telegram" button. |

## Limitations

- A fresh address used once and silent until release is invisible to data. Only time (the maximum wait), contact continuity and one-tap cancel protect.
- Scams paid into an exchange deposit address are recognised as an exchange account and never auto-refunded.
- A send to an address you trust is a plain wallet transfer: it can't be cancelled. The recipients list is stored only in your browser.
- No Token-2022 tokens and no NFTs. While a send waits, its value in dollars moves with the token's price (except for dollar coins).
- Thresholds are starting values, not calibrated on labelled fraud data. The rules are public, so a careful scammer can avoid an automatic return (keep a balance, sweep slowly). The hold, the explanation and cancel remain.
- No labels such as "scam" are ever written on-chain, only a decision and an evidence hash.

## Status

Airlock is in development. The hosted app is a preview: Solana devnet, a test wallet, a rate-limited test-USDC faucet and the real agent.

**The hosted preview is behind this repository.** It runs the previous program, [`toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3`](https://solscan.io/account/toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3?cluster=devnet), where a cancelled send returns to your Airlock account instead of your wallet. The images above come from that version too.

Before real money:

- [ ] Independent audit of the Solana program
- [ ] Program upgrades controlled by a multisig instead of a single key
- [ ] Decision thresholds calibrated on labelled fraud data
- [ ] Hosted app moved to the current program
- [ ] Mainnet release

## Repository

| Path | |
|---|---|
| `chain/` | Anchor program and its integration tests |
| `packages/shared/` | Types, program client, metrics, gates D/S/R1, evidence hashing, copy |
| `apps/worker/` | The agent: recipient investigator, OpenRouter model, gates, signer, listener, crank, REST and SSE. Runs on Node or as a Cloudflare Durable Object (`src/cf/`) |
| `apps/web/` | Next.js app: desktop, mobile |
| `apps/bot/` | Telegram bot |
| `evidence/` | Evidence files of real decisions |
| `scripts/` | Local validator and program build |
| `deploy/` | Cloudflare setup for the worker and bot: [deploy/cloudflare.md](deploy/cloudflare.md). Server setup (systemd, Caddy, HTTPS) and the Vercel guide: [deploy/README.md](deploy/README.md) |

## License

[MIT](LICENSE). Data in the test results and recorded examples: [Powered by CoinGecko API](https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral). Airlock is not affiliated with CoinGecko.
