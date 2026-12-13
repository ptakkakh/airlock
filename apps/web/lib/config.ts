import { PublicKey } from "@solana/web3.js";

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

const DEFAULT_MINT: Record<ClusterName, string> = {
  localnet: "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW",
  devnet: "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW",
  "mainnet-beta": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
};
export const USDC_MINT = new PublicKey(process.env.NEXT_PUBLIC_USDC_MINT || DEFAULT_MINT[CLUSTER]);
export const IS_TEST = CLUSTER !== "mainnet-beta";

export const solscanTx = (sig: string) =>
  `https://solscan.io/tx/${sig}${CLUSTER === "mainnet-beta" ? "" : CLUSTER === "devnet" ? "?cluster=devnet" : `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`}`;
export const solscanAccount = (a: string) =>
  `https://solscan.io/account/${a}${CLUSTER === "mainnet-beta" ? "" : CLUSTER === "devnet" ? "?cluster=devnet" : `?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`}`;
