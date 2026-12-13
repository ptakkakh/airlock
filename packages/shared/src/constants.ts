// Shared constants. Thresholds are the published starting values from SPEC §5.4.
// They are NOT calibrated on labelled fraud data — the README says so.

export type Cluster = "devnet" | "mainnet-beta" | "localnet";

export const MINTS = {
  "mainnet-beta": {
    USDC: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    USDT: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
  },
} as const;

export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
export const TOKEN_PROGRAM_ID = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ASSOCIATED_TOKEN_PROGRAM_ID = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const STABLE_DECIMALS = 6;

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
