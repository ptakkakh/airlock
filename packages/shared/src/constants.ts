// Shared constants. Thresholds are the published starting values from SPEC §5.4.
// They are NOT calibrated on labelled fraud data — the README says so.

export type Cluster = "devnet" | "mainnet-beta" | "localnet";

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
/** Wrapped SOL: SOL waits in the escrow as wSOL and is unwrapped on delivery. */
export const NATIVE_MINT = "So11111111111111111111111111111111111111112";
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

/** A token the app knows by name. Any other classic SPL token works too; it is shown by its mint address
 *  until CoinGecko (through the worker) names it. */
export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  /** pegged to the dollar: amounts are shown with 2 decimals and count 1:1 as USD */
  stable?: boolean;
  /** a test-cluster token that stands in for this mainnet mint (prices, CoinGecko lookups) */
  mainnetMint?: string;
  /** listed only while the wallet holds some (e.g. a second test USDC) */
  onlyWhenHeld?: boolean;
  /** icon URL (CoinGecko's image CDN); the app draws a letter when there is none */
  logo?: string;
}

const CG_IMG = "https://assets.coingecko.com/coins/images/";
const LOGO = {
  SOL: `${CG_IMG}4128/standard/solana.png`,
  USDC: `${CG_IMG}6319/standard/usdc.png`,
  USDT: `${CG_IMG}325/standard/Tether.png`,
  JUP: `${CG_IMG}34188/standard/jup.png`,
  JitoSOL: `${CG_IMG}28046/standard/JitoSOL-200.png`,
  mSOL: `${CG_IMG}17752/standard/mSOL.png`,
  BONK: `${CG_IMG}28600/standard/bonk.jpg`,
  WIF: `${CG_IMG}33566/standard/dogwifhat.jpg`,
};

const SOL: TokenInfo = { mint: NATIVE_MINT, symbol: "SOL", name: "Solana", decimals: 9, logo: LOGO.SOL };

export const KNOWN_TOKENS: Record<Cluster, TokenInfo[]> = {
  "mainnet-beta": [
    SOL,
    { mint: MAINNET_USDC_MINT, symbol: "USDC", name: "USD Coin", decimals: 6, stable: true, logo: LOGO.USDC },
    { mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", symbol: "USDT", name: "Tether USD", decimals: 6, stable: true, logo: LOGO.USDT },
    { mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", symbol: "JUP", name: "Jupiter", decimals: 6, logo: LOGO.JUP },
    { mint: "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", symbol: "JitoSOL", name: "Jito Staked SOL", decimals: 9, logo: LOGO.JitoSOL },
    { mint: "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", symbol: "mSOL", name: "Marinade staked SOL", decimals: 9, logo: LOGO.mSOL },
    { mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", symbol: "BONK", name: "Bonk", decimals: 5, logo: LOGO.BONK },
    { mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm", symbol: "WIF", name: "dogwifhat", decimals: 6, logo: LOGO.WIF },
  ],
  devnet: [
    SOL,
    { mint: "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW", symbol: "USDC", name: "Test USDC", decimals: 6, stable: true, mainnetMint: MAINNET_USDC_MINT, logo: LOGO.USDC },
    { mint: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU", symbol: "USDC", name: "USDC (Circle devnet)", decimals: 6, stable: true, mainnetMint: MAINNET_USDC_MINT, logo: LOGO.USDC, onlyWhenHeld: true },
  ],
  localnet: [
    SOL,
    { mint: "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW", symbol: "USDC", name: "Test USDC", decimals: 6, stable: true, mainnetMint: MAINNET_USDC_MINT, logo: LOGO.USDC },
  ],
};

export const knownToken = (cluster: Cluster, mint: string) => KNOWN_TOKENS[cluster].find((t) => t.mint === mint);

/** What we know about a mint without asking the network: a known token, or a placeholder named by its address. */
export function tokenInfo(cluster: Cluster, mint: string, decimals?: number): TokenInfo {
  return knownToken(cluster, mint) ?? { mint, symbol: `${mint.slice(0, 4)}…`, name: mint, decimals: decimals ?? 0 };
}

/** The mainnet mint whose history and price describe this token (itself on mainnet). */
export const mainnetMintOf = (cluster: Cluster, mint: string) => knownToken(cluster, mint)?.mainnetMint ?? mint;

/** Raw on-chain units → token amount. */
export const fromUnits = (units: bigint | number | string, decimals: number) => Number(BigInt(units)) / 10 ** decimals;
/** Token amount → raw units, without floating-point drift (e.g. "0.1" SOL → 100000000n). */
export function toUnits(amount: string | number, decimals: number): bigint {
  const [whole = "0", frac = ""] = String(amount).trim().split(".");
  return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt((frac + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export const SEEDS = {
  vault: "vault",
  pending: "pending",
} as const;

/** kind of payment, declared by the sender (stored in Pending.kind) */
export enum PaymentKind {
  Person = 0,
  Business = 1,
}

export const DAY = 86_400;

/** Gate thresholds (SPEC §5.4). */
export const T = {
  // Gate D
  canaryLagSecs: 120,
  balancesMaxAgeSecs: 15 * 60,
  // Gate S
  shortenMinAgeDays: 90,
  ordinaryMinBalanceUsd: 20,
  ordinaryMinOutflowsNonHub: 2,
  ordinaryMinReturningPayers: 2,
  ordinaryMinActiveDays: 3,
  newSenders7dMax: 3, // strictly less than
  sweepMedianSafeSecs: 6 * 3600,
  halfMinHistoryDays: 30,
  // Gate R1
  r1MaxAgeDays: 14,
  r1MinDistinctOwners24h: 5,
  r1MinFirstTimeRatio: 0.8,
  r1MinSweptRatio: 0.9,
  r1MaxSweepMedianSecs: 30 * 60,
  r1MaxBalanceUsd: 20,
  r1MaxSweepTargets: 2,
  exchangeMinBalanceUsd: 1_000_000,
  exchangeMinSenders7d: 1000,
  hubMaxHeldRatio: 0.2,
  hubMinYoungFeeders: 3,
  r1MinSecsBetweenEvals: 10 * 60,
  // sweep pairing: an outflow counts as sweeping an inflow if it happens within this horizon
  sweepHorizonSecs: 6 * 3600,
  // budgets (SPEC §5.2)
  investigationMaxCgCalls: 20,
  investigationMaxRpcCalls: 40,
  investigationMaxMs: 60_000,
  recheckMaxCgCalls: 6,
} as const;

export const COINGECKO_ATTRIBUTION = "Powered by CoinGecko API";
export const COINGECKO_URL = "https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral";
