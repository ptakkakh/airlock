// Airlock worker ("control tower"): API + listener + investigator/signer + crank + optional sampler.
// Starts and serves the API even with zero secrets; then every decision is "hold to max" with an
// "incomplete data" card and nothing is ever refunded.

import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { COINGECKO_ATTRIBUTION } from "@airlock/shared";
import {
  AGENT, CG_HISTORY_START, CLUSTER, COINGECKO_API_KEY, CRANK, DATA_LABEL, DATA_SOURCE, DB_PATH, EVIDENCE_DIR, IS_TEST,
  PROGRAM_ID, RPC_URL, TELEGRAM_BOT_USERNAME, WORKER_PORT,
} from "./env.js";
import { createApp } from "./api.js";
import { checkRecipient } from "./check.js";
import { DEFAULT_MODEL, serverLlm } from "./llm.js";
import { enqueue, isBusy } from "./agent.js";
import { startListener, upsertFromChain } from "./listener.js";
import { startCrank } from "./crank.js";
import { faucet } from "./faucet.js";
import { tokenQuotes } from "./tokens.js";
import { samplerWanted, startSampler } from "./sampler.js";
import { conn, topUpLocal } from "./chain.js";

const flags = {
  coingecko: DATA_SOURCE === "coingecko" && !!COINGECKO_API_KEY,
  dataSource: DATA_SOURCE,
  llm: serverLlm(),
  agentKey: !!AGENT,
  crankKey: !!CRANK,
  sampler: samplerWanted(),
  telegram: !!TELEGRAM_BOT_USERNAME,
};

function banner() {
  const on = (b: boolean) => (b ? "on " : "OFF");
  console.log(`\n  Airlock tower · ${CLUSTER} · ${RPC_URL}\n  program ${PROGRAM_ID.toBase58()} · db ${DB_PATH} · evidence ${EVIDENCE_DIR}`);
  const source = DATA_SOURCE === "helius" || flags.coingecko;
  console.log(`  [${on(source)}] recipient history from ${DATA_LABEL}${!source ? " — no COINGECKO_API_KEY: data is incomplete, every decision = hold to max (gate D), never refund" : DATA_SOURCE === "helius" ? " (DATA_RPC_URL must be a Helius address; on any other RPC the data is incomplete and nothing is refunded)" : ""}`);
  console.log(`  [${on(flags.llm)}] LLM investigator via OpenRouter ${flags.llm ? `(default ${DEFAULT_MODEL})` : "— no OPENROUTER_API_KEY (or AGENT_LLM=0): fixed plan unless a wallet set its own key"}`);
  console.log(`  [${on(flags.agentKey)}] agent key ${AGENT ? AGENT.publicKey.toBase58() : "— decisions are recorded off-chain only"}`);
  console.log(`  [${on(flags.crankKey)}] crank key ${CRANK ? CRANK.publicKey.toBase58() : "— no automatic release() (anyone can still release)"}`);
  console.log(`  [${on(flags.sampler)}] read-only sampler${flags.sampler ? "" : " (enable with SAMPLER=1)"}`);
  console.log(`  [${on(flags.telegram)}] Telegram links${IS_TEST ? " · /dev/faucet enabled (test cluster)" : ""}`);
  if (flags.coingecko) console.log(`  CoinGecko Solana wallet history assumed from ${new Date(CG_HISTORY_START * 1000).toISOString().slice(0, 10)} · ${COINGECKO_ATTRIBUTION}\n`);
}

async function main() {
  banner();
  const app = createApp({
    enqueue, isBusy, upsertFromChain, faucet, tokens: tokenQuotes, check: (o) => checkRecipient(o),
    status: () => ({ ...flags }),
    peer: (c) => getConnInfo(c).remote.address,
  });
  serve({ fetch: app.fetch, port: WORKER_PORT }, (info) => console.log(`  API listening on http://localhost:${info.port}`));

  try {
    const v = await conn.getVersion();
    console.log(`  RPC ok (solana-core ${v["solana-core"]})`);
    if (CLUSTER === "localnet") for (const k of [AGENT, CRANK]) if (k) await topUpLocal(k.publicKey);
  } catch (e) {
    console.warn(`  RPC unreachable (${(e as Error).message}) — listener/crank will keep retrying`);
  }
  const stops = [startListener(), startCrank(), startSampler()].filter(Boolean) as (() => void)[];
  const shutdown = () => { for (const s of stops) s(); process.exit(0); };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((e) => { console.error(e); process.exit(1); });
