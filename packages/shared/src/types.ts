// Domain types shared by worker, web, bot and CLI.

/** A transfer row from CoinGecko `/onchain/networks/solana/wallets/{addr}/transfers`. */
export interface CgTransferRow {
  block_number?: number;
  tx_hash: string;
  direction: "in" | "out";
  token_address: string;
  amount_raw: string;
  amount: string | null;
  block_timestamp: string; // ISO or unix — normalised by the client
  from_address: string;
  to_address: string;
  name?: string;
  symbol?: string;
  decimals: number;
}

/** A transfer after owner-mapping (token account → wallet owner) and normalisation. */
export interface Transfer {
  txHash: string;
  ts: number; // unix seconds
  direction: "in" | "out";
  token: string;
  amount: number; // whole tokens (e.g. 0.25 SOL), not dollars
  usd: number; // USD value (price lookup for non-stables)
  fromOwner: string;
  toOwner: string;
  /** false when the owner could not be resolved (closed account, missing field) */
  mapped: boolean;
}

/** Facts about the address the recipient sweeps funds to (second hop). */
export interface HubFacts {
  address: string;
  totalValueUsd: number | null;
  senders7d: number | null;
  /** share of 7-day inflows still held: balance / inflow7d */
  heldRatio: number | null;
  /** number of other <14-day-old addresses feeding the hub with the same in→sweep pattern */
  youngFeeders: number | null;
  txHashes: string[];
}

export interface ContactCheck {
  /** known address of the contact (K) */
  known: string;
  /** K is alive (activity in the last 7 days) */
  alive: boolean;
  /** K paid R in the available window */
  linked: boolean;
  txHashes: string[];
}

/** Everything the deterministic gates need. Produced by the investigator from raw CG + RPC data. */
export interface Observation {
  recipient: string;
  now: number;
  isSelf: boolean;
  kind: 0 | 1;
  releaseTs: number;
  createdTs: number;
  floorTs: number;
  maxTs: number;
  /** recipient's transfers (owner-mapped), as far back as CG returns, newest data included */
  transfers: Transfer[];
  balanceUsd: number | null;
  balancesUpdatedAt: number | null; // unix
  /** age by CoinGecko: days since the oldest transfer seen in age probes (null = unknown) */
  cgAgeDays: number | null;
  /** lower bound of age from RPC signatures (days), null = not measured */
  rpcAgeFloorDays: number | null;
  /** oldest date CG has Solana wallet history for (unix) */
  cgHistoryStart: number;
  hubs: HubFacts[];
  contact: ContactCheck | null;
  /** data completeness inputs for gate D */
  completeness: {
    allCallsOk: boolean;
    paginationComplete: boolean;
    budgetExceeded: boolean;
    /** RPC canary: newest signature older than 2 min that is missing in CG */
    canaryMissingInCg: boolean;
  };
  /** previous evaluation where all R1 conditions 1–7 held (unix), for the 2-in-a-row rule */
  previousR1PassTs: number | null;
}

export interface Metric {
  id: string;
  value: number | string | boolean | null;
  txHashes: string[];
}

export interface Condition {
  id: string;
  /** short English label; UI translates via copy table */
  label: string;
  pass: boolean;
  metricIds: string[];
}

export type Decision =
  | "shorten_floor" // land early (floor)
  | "half" // half window
  | "max" // hold to max (default)
  | "extend_max" // data incomplete after a previous shorten
  | "refund" // R1 satisfied twice in a row
  | "refund_pending"; // R1 satisfied once — needs a second evaluation

export interface GateResult {
  decision: Decision;
  /** target release ts for shorten/half/extend */
  targetTs: number | null;
  hypothesis: Hypothesis;
  d: { pass: boolean; conditions: Condition[] };
  s: { pass: boolean; conditions: Condition[] };
  r1: { pass: boolean; passesInARow: number; conditions: Condition[] };
  metrics: Metric[];
}

export type Hypothesis =
  | "H1_person_with_history"
  | "H2_shop_or_freelancer"
  | "H3_exchange_deposit"
  | "H4_fresh_quiet"
  | "H5_flow_through_mule"
  | "H6_aggregating_mule"
  | "H7_old_address_new_rhythm"
  | "H8_not_this_contact"
  | "unknown";

export interface CallLog {
  url: string; // without the API key
  params: Record<string, string | number>;
  ts: number;
  status: number;
  ms: number;
  sha256Body: string;
  /** coingecko or helius = signals; rpc = plain Solana RPC, which can only veto */
  source: "coingecko" | "helius" | "rpc";
  tool: string;
}

export interface Evidence {
  pending: string;
  decision: Decision;
  rule: "D" | "S" | "HALF" | "MAX" | "R1";
  gates: GateResult["d"] & { s: GateResult["s"]; r1: GateResult["r1"] };
  metrics: Metric[];
  calls: CallLog[];
  owner_map: Record<string, string>;
  hypothesis: Hypothesis;
  card: ExplanationCard;
  model: string;
  prompt_version: string;
  created_at: number;
}

export interface ExplanationLine {
  pass: boolean;
  text: string;
  txHashes: string[];
}

export interface ExplanationCard {
  headline: string;
  lines: ExplanationLine[];
  advice: string;
  sources: { coingeckoCalls: number; /** absent on cards made before Helius was a source */ heliusCalls?: number; rpcCalls: number; endpoints: string[] };
}

/** State of a pending send as served by the worker API. */
export type FlightStatus = "in_air" | "landed" | "returned" | "cancelled";

export interface FlightDto {
  pending: string;
  vault: string;
  owner: string;
  recipient: string;
  mint: string;
  /** e.g. "SOL", "USDC"; a short mint address for a token nobody has named */
  symbol: string;
  decimals: number;
  amount: number; // token units
  nonce: number;
  createdTs: number;
  floorTs: number;
  maxTs: number;
  releaseTs: number;
  isSelf: boolean;
  kind: 0 | 1;
  /** paid to a protected address from any wallet: a return goes to the owner's wallet, not into Airlock */
  fromLane?: boolean;
  status: FlightStatus;
  decision: Decision | null;
  evidenceHash: string | null;
  card: ExplanationCard | null;
  label: string | null;
  lastTx: string | null;
  updatedAt: number;
}

/** Investigation log line streamed to the UI ("tower radio"). */
export interface RadioLine {
  pending: string;
  ts: number;
  kind: "call" | "thought" | "decision" | "tx" | "error";
  text: string;
  meta?: Record<string, unknown>;
}
