import { PublicKey } from "@solana/web3.js";
import { KNOWN_TOKENS, type TokenInfo } from "@airlock/shared";

export type ClusterName = "localnet" | "devnet" | "mainnet-beta";

export const CLUSTER = (process.env.NEXT_PUBLIC_SOLANA_CLUSTER ?? "localnet") as ClusterName;
const PUBLIC_RPC = CLUSTER === "localnet" ? "http://127.0.0.1:8899" : CLUSTER === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com";
const configured = process.env.NEXT_PUBLIC_RPC_URL ?? PUBLIC_RPC;
/** A path like "/api/rpc" means the same-origin proxy (the private RPC key stays on the server). */
export const RPC_URL = configured.startsWith("/")
  ? (typeof window === "undefined" ? `http://localhost${configured}` : `${window.location.origin}${configured}`)
  : configured;
/** Confirmations subscribe over WebSocket; the proxy is HTTP only, so those go to the public endpoint. */
export const RPC_WS = process.env.NEXT_PUBLIC_RPC_WS
  ?? (configured.startsWith("/") ? PUBLIC_RPC.replace(/^http/, "ws") : undefined);
export const PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_PROGRAM_ID || "toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3");
export const WORKER_URL = process.env.NEXT_PUBLIC_WORKER_URL ?? (typeof window !== "undefined" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname) ? "http://localhost:8790" : "");
export const TELEGRAM_BOT = process.env.NEXT_PUBLIC_TELEGRAM_BOT ?? "";

/** Tokens shown even at a zero balance, in this order; any other SPL token appears once the wallet holds it. */
const usdcOverride = process.env.NEXT_PUBLIC_USDC_MINT;
export const TOKENS: TokenInfo[] = KNOWN_TOKENS[CLUSTER].map((t, i, all) => t.symbol === "USDC" && i === all.findIndex((x) => x.symbol === "USDC") && usdcOverride && !KNOWN_TOKENS[CLUSTER].some((k) => k.mint === usdcOverride)
  ? { ...t, mint: usdcOverride } : t);
/** What a new user sees first: the dollar coin (the faucet hands it out on test networks). */
export const DEFAULT_MINT = (TOKENS.find((t) => t.symbol === "USDC") ?? TOKENS[0]!).mint;
export const IS_TEST = CLUSTER !== "mainnet-beta";

export const solscanTx = (sig: string) =>
  `https://solscan.io/tx/${sig}${CLUSTER === "mainnet-beta" ? "" : CLUSTER === "devnet" ? "?cluster=devnet" : `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`}`;
export const solscanAccount = (a: string) =>
  `https://solscan.io/account/${a}${CLUSTER === "mainnet-beta" ? "" : CLUSTER === "devnet" ? "?cluster=devnet" : `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`}`;
