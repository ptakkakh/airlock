// Data sources with a per-investigation budget and a call log (URL without key, params, status, sha256 of body).
// Only the history source (CoinGecko or Helius) can TRIGGER an action. RPC only maps owners, checks freshness
// and bounds age — it can only veto.

import { Connection, PublicKey, type ParsedAccountData } from "@solana/web3.js";
import { ata, sha256Hex, T, type CallLog, type CgTransferRow, type Transfer } from "@airlock/shared";
import { COINGECKO_API_KEY, COINGECKO_BASE_URL, DATA_RPC_URL, MAINNET_USDC } from "./env.js";
import { ownerCache } from "./db.js";
import { fetchMs, fetchT, pause, runNow } from "./runtime.js";

export class BudgetExceeded extends Error {}

const STABLE_SYMBOLS = new Set(["USDC", "USDT", "PYUSD", "USDS", "USDG", "FDUSD"]);

export interface Ctx {
  calls: CallLog[];
  cgBudget: number;
  rpcBudget: number;
  deadline: number;
  allCgOk: boolean;
  paginationComplete: boolean;
  budgetExceeded: boolean;
  onCall?: (c: CallLog) => void;
}

/** A run on Cloudflare is spread over several invocations; its wall-clock deadline is then set to "never" (the request budget still applies). */
export const limits = { noDeadline: false };

export function newCtx(cgBudget: number = T.investigationMaxCgCalls, rpcBudget: number = T.investigationMaxRpcCalls, ms: number = T.investigationMaxMs, onCall?: (c: CallLog) => void): Ctx {
  return { calls: [], cgBudget, rpcBudget, deadline: limits.noDeadline ? Number.MAX_SAFE_INTEGER : Date.now() + ms, allCgOk: true, paginationComplete: true, budgetExceeded: false, onCall };
}

/** Calls to the source of signals (CoinGecko or Helius), as opposed to the plain RPC that can only veto. */
const cgUsed = (c: Ctx) => c.calls.filter((x) => x.source !== "rpc").length;
const rpcUsed = (c: Ctx) => c.calls.filter((x) => x.source === "rpc").length;

// ---------------------------------------------------------------- CoinGecko

/** Budget gate shared by every CoinGecko call (real or test double). Throws BudgetExceeded. */
export function checkCgBudget(ctx: Ctx) {
  if (cgUsed(ctx) >= ctx.cgBudget || Date.now() > ctx.deadline) {
    ctx.budgetExceeded = true;
    throw new BudgetExceeded(`data budget exhausted (${ctx.cgBudget} calls / ${T.investigationMaxMs} ms)`);
  }
}

export function logCall(ctx: Ctx, log: CallLog) {
  ctx.calls.push(log);
  if (log.source !== "rpc" && log.status !== 200) ctx.allCgOk = false;
  ctx.onCall?.(log);
}

/** strip anything that could carry the key */
const redact = (url: string) => url.replace(COINGECKO_BASE_URL, "").replace(/([?&])x_cg_[a-z_]+=[^&]*/gi, "$1");

export async function cg<T>(ctx: Ctx, tool: string, path: string, params: Record<string, string | number> = {}): Promise<{ status: number; body: T | null }> {
  checkCgBudget(ctx);
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
  const url = `${COINGECKO_BASE_URL}${path}${qs ? `?${qs}` : ""}`;
  if (!COINGECKO_API_KEY) {
    logCall(ctx, { url: redact(url), params, ts: now(), status: 0, ms: 0, sha256Body: "", source: "coingecko", tool });
    return { status: 0, body: null };
  }
  let status = 0, text = "", t0 = Date.now();
  // 2 retries with exponential backoff on 429 / 5xx / timeout
  for (let attempt = 0; attempt < 3; attempt++) {
    t0 = Date.now();
    try {
      const r = await globalThis.fetch(url, { headers: { "x-cg-pro-api-key": COINGECKO_API_KEY, accept: "application/json" }, signal: AbortSignal.timeout(15_000) });
      status = r.status;
      text = await r.text();
      if ((status === 429 || status >= 500) && attempt < 2) { await pause(500 * 2 ** attempt); continue; }
      break;
    } catch {
      status = 0; text = "";
      if (attempt < 2) await pause(500 * 2 ** attempt);
    }
  }
  logCall(ctx, { url: redact(url), params, ts: fetchT(), status, ms: fetchMs(Date.now() - t0), sha256Body: text ? sha256Hex(text) : "", source: "coingecko", tool });
  if (status !== 200) return { status, body: null };
  try { return { status, body: JSON.parse(text) as T }; } catch { ctx.allCgOk = false; return { status, body: null }; }
}

interface TransfersResp { data: CgTransferRow[] | { attributes: CgTransferRow }[]; meta?: { next_cursor?: string | null } }

/**
 * Rows of /transfers with cursor pagination up to `pages`. Returns null when the call failed.
 * `critical`: running out of pages makes the data incomplete (gate D2). Glance-type calls are not critical.
 */
export async function transfers(ctx: Ctx, tool: string, addr: string, params: Record<string, string | number>, pages = 3, critical = true): Promise<CgTransferRow[] | null> {
  const rows: CgTransferRow[] = [];
  let cursor: string | null | undefined;
  for (let p = 0; p < pages; p++) {
    const q = { per_page: 300, ...params, ...(cursor ? { cursor } : {}) };
    const r = await cg<TransfersResp>(ctx, tool, `/onchain/networks/solana/wallets/${addr}/transfers`, q);
    if (!r.body) { if (p > 0 && critical) ctx.paginationComplete = false; return p > 0 ? rows : null; }
    const data = Array.isArray(r.body.data) ? r.body.data : [];
    // tolerate JSON:API-style {attributes} wrapping
    for (const d of data as any[]) rows.push(d.attributes ?? d);
    cursor = r.body.meta?.next_cursor ?? (r.body as any).next_cursor ?? (r.body as any).links?.next_cursor;
    if (!cursor || Number(q.per_page) <= 1) return rows;
  }
  if (critical) ctx.paginationComplete = false;
  return rows;
}

export async function balances(ctx: Ctx, addr: string): Promise<{ totalValueUsd: number | null; updatedAt: number | null } | null> {
  const r = await cg<any>(ctx, "balances", `/onchain/wallets/${addr}/balances`, { networks: "solana", per_page: 100 });
  if (!r.body) return null;
  const a = r.body.data?.attributes ?? r.body.data ?? r.body;
  const total = Number(a.total_value_usd ?? NaN);
  const nets: any[] = a.networks ?? [];
  const upd = nets.map((n) => Date.parse(n.last_updated_at)).filter((x) => Number.isFinite(x));
  return { totalValueUsd: Number.isFinite(total) ? total : null, updatedAt: upd.length ? Math.floor(Math.max(...upd) / 1000) : null };
}

export async function trades(ctx: Ctx, addr: string) {
  const t = runNow();
  const r = await cg<any>(ctx, "trades", `/onchain/networks/solana/wallets/${addr}/trades`, { from: t - 86400, to: t, per_page: 100 });
  return r.body ? ((r.body.data ?? []) as any[]).map((d) => d.attributes ?? d) : null;
}

const priceCache = new Map<string, { usd: number; at: number }>();
export async function prices(ctx: Ctx, mints: string[]): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const need = mints.filter((m) => { const c = priceCache.get(m); if (c && now() - c.at < 300) { out[m] = c.usd; return false; } return true; });
  if (!need.length) return out;
  const r = await cg<any>(ctx, "token_price", `/onchain/simple/networks/solana/token_price/${need.slice(0, 100).join(",")}`, { include_total_reserve_in_usd: "true" });
  const tp = r.body?.data?.attributes?.token_prices ?? {};
  for (const [m, v] of Object.entries(tp)) { const usd = Number(v); if (Number.isFinite(usd)) { out[m] = usd; priceCache.set(m, { usd, at: now() }); } }
  return out;
}

export async function credits(ctx: Ctx) {
  const r = await cg<any>(ctx, "key", "/key");
  return r.body;
}

// ---------------------------------------------------------------- RPC (mainnet data RPC)

export const dataConn = new Connection(DATA_RPC_URL, { commitment: "confirmed", fetch: (...a: Parameters<typeof fetch>) => globalThis.fetch(...a) });

async function rpc<T>(ctx: Ctx, tool: string, method: string, f: () => Promise<T>): Promise<T> {
  if (rpcUsed(ctx) >= ctx.rpcBudget) { ctx.budgetExceeded = true; throw new BudgetExceeded(`RPC budget exhausted (${ctx.rpcBudget})`); }
  const t0 = Date.now();
  try {
    const v = await f();
    logCall(ctx, { url: method, params: {}, ts: fetchT(), status: 200, ms: fetchMs(Date.now() - t0), sha256Body: sha256Hex(JSON.stringify(v ?? null, (_, x) => (typeof x === "bigint" ? x.toString() : x))), source: "rpc", tool });
    return v;
  } catch (e) {
    logCall(ctx, { url: method, params: {}, ts: fetchT(), status: 500, ms: fetchMs(Date.now() - t0), sha256Body: "", source: "rpc", tool });
    throw e;
  }
}

/** Map token accounts → wallet owners (one getMultipleParsedAccounts per 100 addresses, cached). */
export async function mapOwners(ctx: Ctx, addrs: string[]): Promise<Map<string, { owner: string; mapped: boolean }>> {
  const out = new Map<string, { owner: string; mapped: boolean }>();
  const todo: string[] = [];
  for (const a of new Set(addrs)) {
    const c = ownerCache.get(a);
    if (c) out.set(a, c); else todo.push(a);
  }
  for (let i = 0; i < todo.length; i += 100) {
    const chunk = todo.slice(i, i + 100);
    let infos: Awaited<ReturnType<Connection["getMultipleParsedAccounts"]>>["value"];
    try {
      infos = (await rpc(ctx, "owner_of", "getMultipleParsedAccounts", () => dataConn.getMultipleParsedAccounts(chunk.map((a) => new PublicKey(a))))).value;
    } catch { for (const a of chunk) out.set(a, { owner: a, mapped: false }); continue; }
    chunk.forEach((a, j) => {
      const info = infos[j];
      const parsed = (info?.data as ParsedAccountData | undefined)?.parsed;
      if (info && (info.data as ParsedAccountData).program?.startsWith("spl-token") && parsed?.info?.owner) {
        out.set(a, { owner: parsed.info.owner, mapped: true }); ownerCache.put(a, parsed.info.owner, true);
      } else if (info) {
        // a wallet (system-owned) or other account: it is its own owner
        out.set(a, { owner: a, mapped: true }); ownerCache.put(a, a, true);
      } else {
        out.set(a, { owner: a, mapped: false }); // closed account: counted separately, flagged unmapped
      }
    });
  }
  return out;
}

/** Lower bound of address age from RPC signatures (owner + its USDC ATA), ≤5 pages each. null if unknowable. */
export async function rpcAge(ctx: Ctx, addr: string): Promise<{ floorDays: number | null; exhausted: boolean }> {
  let oldest: number | null = null;
  let exhausted = false;
  for (const target of [addr, ata(new PublicKey(addr), MAINNET_USDC).toBase58()]) {
    let before: string | undefined;
    for (let page = 0; page < 5; page++) {
      const sigs = await rpc(ctx, "rpc_age", "getSignaturesForAddress", () => dataConn.getSignaturesForAddress(new PublicKey(target), { limit: 1000, before }, "confirmed"));
      for (const s of sigs) if (s.blockTime && (oldest === null || s.blockTime < oldest)) oldest = s.blockTime;
      if (sigs.length < 1000) break;
      before = sigs[sigs.length - 1]!.signature;
      if (page === 4) exhausted = true;
    }
  }
  return { floorDays: oldest === null ? 0 : (runNow() - oldest) / 86400, exhausted };
}

/** Freshness canary: recent balance-changing USDC signatures older than 2 min must already be in CoinGecko. */
export async function freshCanary(ctx: Ctx, addr: string, cgTxs: Set<string>): Promise<{ missing: string[] }> {
  const usdcAta = ata(new PublicKey(addr), MAINNET_USDC);
  const sigs = await rpc(ctx, "fresh_canary", "getSignaturesForAddress", () => dataConn.getSignaturesForAddress(usdcAta, { limit: 5 }, "confirmed"));
  const missing: string[] = [];
  for (const s of sigs) {
    if (s.err || !s.blockTime || runNow() - s.blockTime < T.canaryLagSecs || runNow() - s.blockTime > 7 * 86400) continue;
    if (cgTxs.has(s.signature)) continue;
    // only count transactions that actually moved this account's token balance (ATA creation etc. are not transfers)
    const tx = await rpc(ctx, "fresh_canary", "getParsedTransaction", () => dataConn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }));
    const keys = tx?.transaction.message.accountKeys.map((k) => k.pubkey.toBase58()) ?? [];
    const idx = keys.indexOf(usdcAta.toBase58());
    const pre = tx?.meta?.preTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? "0";
    const post = tx?.meta?.postTokenBalances?.find((b) => b.accountIndex === idx)?.uiTokenAmount.amount ?? "0";
    if (idx >= 0 && pre !== post) missing.push(s.signature);
  }
  return { missing };
}

// ---------------------------------------------------------------- normalisation

export function parseTs(v: string | number): number {
  if (typeof v === "number") return v > 1e12 ? Math.floor(v / 1000) : v;
  const n = Number(v);
  if (Number.isFinite(n)) return n > 1e12 ? Math.floor(n / 1000) : n;
  return Math.floor(Date.parse(v) / 1000);
}

export async function normalise(ctx: Ctx, subject: string, rows: CgTransferRow[]): Promise<{ transfers: Transfer[]; ownerMap: Record<string, string> }> {
  const map = await mapOwners(ctx, rows.flatMap((r) => [r.from_address, r.to_address]));
  const nonStable = [...new Set(rows.filter((r) => !STABLE_SYMBOLS.has((r.symbol ?? "").toUpperCase())).map((r) => r.token_address))];
  let px: Record<string, number> = {};
  if (nonStable.length) { try { px = await prices(ctx, nonStable); } catch { /* budget: unpriced → usd 0 */ } }
  return toTransfers(subject, rows, (a) => map.get(a) ?? { owner: a, mapped: false }, px);
}

/** Rows of either source → deduplicated transfers between wallet owners, valued in USD where a price is known. */
export function toTransfers(subject: string, rows: CgTransferRow[], ownerOf: (addr: string) => { owner: string; mapped: boolean }, px: Record<string, number>): { transfers: Transfer[]; ownerMap: Record<string, string> } {
  const ownerMap: Record<string, string> = {};
  const seen = new Set<string>();
  const out: Transfer[] = [];
  for (const r of rows) {
    const key = `${r.tx_hash}:${r.direction}:${r.from_address}:${r.to_address}:${r.amount_raw}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const from = ownerOf(r.from_address), to = ownerOf(r.to_address);
    ownerMap[r.from_address] = from.owner; ownerMap[r.to_address] = to.owner;
    const amount = r.amount != null ? Number(r.amount) : Number(r.amount_raw) / 10 ** (r.decimals ?? 0);
    const stable = STABLE_SYMBOLS.has((r.symbol ?? "").toUpperCase());
    const counterparty = r.direction === "in" ? from : to;
    out.push({
      txHash: r.tx_hash, ts: parseTs(r.block_timestamp), direction: r.direction, token: r.symbol ?? r.token_address, amount,
      usd: stable ? amount : amount * (px[r.token_address] ?? 0),
      fromOwner: r.direction === "in" ? from.owner : subject, toOwner: r.direction === "out" ? to.owner : subject,
      mapped: counterparty.mapped,
    });
  }
  return { transfers: out, ownerMap };
}

export const now = () => Math.floor(Date.now() / 1000);
