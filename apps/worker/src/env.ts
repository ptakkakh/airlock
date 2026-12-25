import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, PublicKey } from "@solana/web3.js";

// load the repo-root .env (if present) without a dependency
for (const p of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
  if (existsSync(p)) {
    try { process.loadEnvFile(p); } catch { /* ignore malformed */ }
    break;
  }
}

const str = (k: string, d = "") => (process.env[k] ?? d).trim();

export const CLUSTER = (str("SOLANA_CLUSTER", "localnet") || "localnet") as "localnet" | "devnet" | "mainnet-beta";
export const RPC_URL = str("RPC_URL", CLUSTER === "localnet" ? "http://127.0.0.1:8899" : CLUSTER === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com");
export const RPC_WS_URL = str("RPC_WS_URL") || undefined;
/** Mainnet RPC used by the investigator for mainnet recipients (owner mapping, age, canary) and by the sampler. */
export const DATA_RPC_URL = str("DATA_RPC_URL", "https://api.mainnet-beta.solana.com");
export const PROGRAM_ID = new PublicKey(str("PROGRAM_ID") || "toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3");
export const USDC_MINT = new PublicKey(str("USDC_MINT") || (CLUSTER === "mainnet-beta" ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v" : "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW"));
/** On mainnet, recipients live on mainnet and CoinGecko indexes them. On test clusters we still ask CoinGecko about the same address on mainnet Solana. */
export const MAINNET_USDC = new PublicKey("EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v");

export const COINGECKO_API_KEY = str("COINGECKO_API_KEY");
export const COINGECKO_BASE_URL = str("COINGECKO_BASE_URL", "https://pro-api.coingecko.com/api/v3");
/**
 * Where the recipient's history comes from: "coingecko", or "helius" = indexed Solana data through DATA_RPC_URL.
 * Unset: CoinGecko when there is a key for it, otherwise Helius.
 */
export const DATA_SOURCE = (["coingecko", "helius"].includes(str("DATA_SOURCE")) ? str("DATA_SOURCE") : COINGECKO_API_KEY ? "coingecko" : "helius") as "coingecko" | "helius";
export const DATA_LABEL = DATA_SOURCE === "helius" ? "Helius" : "CoinGecko";
export const CG_HISTORY_START = Math.floor(new Date(str("CG_HISTORY_START", "2024-06-01") + "T00:00:00Z").getTime() / 1000);

// LLM settings (OpenRouter key/model, per-wallet overrides) live in llm.ts.

export const WORKER_PORT = Number(str("WORKER_PORT", "8790"));
export const DB_PATH = str("WORKER_DB_PATH", "./airlock.sqlite");
export const EVIDENCE_DIR = str("EVIDENCE_DIR", resolve(process.cwd(), "../../evidence/decisions"));
export const BOT_INTERNAL_URL = str("BOT_INTERNAL_URL", "http://localhost:8788");
export const INTERNAL_SECRET = str("INTERNAL_SECRET", "change-me");
export const TELEGRAM_BOT_USERNAME = str("TELEGRAM_BOT_USERNAME");
export const WEB_APP_URL = str("WEB_APP_URL", "http://localhost:3000");
export const ALLOWED_ORIGINS = str("ALLOWED_ORIGINS", "*");
/** Optional ping URL of an external monitor; whoever knows it can silence the alarm, so it is a secret. */
export const HEARTBEAT_URL = str("HEARTBEAT_URL");

function loadKeypair(envKey: string, fallbackName: string): Keypair | null {
  // hosted without a disk (Cloudflare): the keypair JSON array is a secret, e.g. AGENT_KEYPAIR_JSON
  const inline = str(envKey.replace(/_PATH$/, "_JSON"));
  if (inline) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(inline)));
  const candidates = [str(envKey), resolve(process.cwd(), `../../keys/${fallbackName}.json`)].filter(Boolean);
  for (const p of candidates) {
    if (existsSync(p)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
  }
  return null;
}

/** Signs only shorten/extend/refund. Never in the frontend or the repo. */
export const AGENT = loadKeypair("AGENT_KEYPAIR_PATH", "agent");
/** Pays for release() cranks (anyone could do it). On test clusters also the test-mint authority (faucet). */
export const CRANK = loadKeypair("CRANK_KEYPAIR_PATH", "crank");

export const IS_TEST = CLUSTER !== "mainnet-beta";

/** "owner" (default) = ask CoinGecko about the wallet; "ata" = ask about its USDC token account instead. */
export const CG_SUBJECT_MODE = (str("CG_SUBJECT_MODE", "owner") === "ata" ? "ata" : "owner") as "owner" | "ata";
/** Minimum seconds between two manual rechecks of the same flight (R1.8 separately requires ≥10 min between passing evaluations). */
export const RECHECK_MIN_SECS = Number(str("RECHECK_MIN_SECS", "60"));
export const SAMPLER_ENABLED = str("SAMPLER") === "1";
export const SAMPLER_EVERY_MIN = Number(str("SAMPLER_EVERY_MIN", "60"));
export const SAMPLER_PER_RUN = Number(str("SAMPLER_PER_RUN", "3"));
/** LLM headline / investigation can be disabled explicitly even with credentials. */
export const LLM_DISABLED = str("AGENT_LLM") === "0";
