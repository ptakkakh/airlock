// The same questions as sources.ts, answered from Solana itself: the indexed methods of a Helius RPC
// (getTransfersByAddress, searchAssets, getAssetBatch) instead of CoinGecko. Needs only DATA_RPC_URL.
// Counterparties come back as wallet owners, SOL included, and history reaches back to the first transfer.

import { sha256Hex, DAY, type CgTransferRow, type LifeRow } from "@airlock/shared";
import { DATA_RPC_URL } from "./env.js";
import { checkCgBudget, freshCanary, logCall, now, rpcAge, toTransfers, type Ctx } from "./sources.js";
import { fetchMs, fetchT, pause, runNow } from "./runtime.js";
import type { SourcesApi } from "./investigator.js";

const NATIVE = "So11111111111111111111111111111111111111111"; // how Helius marks SOL that was never wrapped
export const WSOL = "So11111111111111111111111111111111111111112";
const SYMBOLS: Record<string, string> = {
  [NATIVE]: "SOL", [WSOL]: "SOL",
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "USDC", Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "USDT",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "PYUSD", USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA: "USDS",
};
/** Rows per request; CoinGecko gives 300, so one of its pages is three of ours. */
const PAGE = 100, PAGE_RATIO = 3;

/**
 * Smaller transfers are not payments: token-account rent, address-poisoning dust, airdrops of worthless tokens (a token
 * without a price counts as 0). Anyone can send them to anyone, so they may neither make an address look busy and
 * ordinary nor hide that everything else was swept.
 */
const MIN_USD = 0.5;

interface Row { signature: string; blockTime: number | null; type: string; fromUserAccount: string | null; toUserAccount: string | null; mint: string; amount: string; decimals: number; uiAmount?: string }

/** One logged and budgeted JSON-RPC call. null = it failed (the investigation then counts as incomplete). */
async function call<T>(ctx: Ctx, tool: string, method: string, params: unknown, shown: Record<string, string | number>): Promise<T | null> {
  checkCgBudget(ctx);
  const body = JSON.stringify({ jsonrpc: "2.0", id: "1", method, params });
  let status = 0, text = "", result: T | null = null, t0 = Date.now();
  for (let attempt = 0; attempt < 3; attempt++) {
    t0 = Date.now(); status = 0; text = ""; result = null;
    try {
      const r = await globalThis.fetch(DATA_RPC_URL, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(15_000) });
      status = r.status;
      text = await r.text();
      if (status === 200) {
        const j = JSON.parse(text) as { result?: T; error?: { code: number; message: string } };
        if (j.error || j.result === undefined) status = j.error?.code === -32429 ? 429 : 502; // JSON-RPC reports errors with HTTP 200
        else result = j.result;
      }
    } catch { status = 0; }
    // a method this RPC does not have, or a bad request, will not work the second time either
    if (result !== null || (status !== 0 && status !== 429 && status < 500) || /-3260[0-2]\b/.test(text)) break;
    if (attempt < 2) await pause(500 * 2 ** attempt);
  }
  logCall(ctx, { url: method, params: shown, ts: fetchT(), status, ms: fetchMs(Date.now() - t0), sha256Body: text ? sha256Hex(text) : "", source: "helius", tool });
  return result;
}

const toRow = (addr: string) => (r: Row): CgTransferRow[] => {
  // mints, burns and transfers to yourself have no counterparty
  if (r.type !== "transfer" || !r.fromUserAccount || !r.toUserAccount || r.fromUserAccount === r.toUserAccount || !r.blockTime) return [];
  const mint = r.mint === NATIVE ? WSOL : r.mint;
  return [{
    tx_hash: r.signature, direction: r.toUserAccount === addr ? "in" : "out", token_address: mint, symbol: SYMBOLS[mint] ?? "", decimals: r.decimals,
    amount_raw: r.amount, amount: r.uiAmount ?? String(Number(r.amount) / 10 ** r.decimals), block_timestamp: new Date(r.blockTime * 1000).toISOString(), from_address: r.fromUserAccount, to_address: r.toUserAccount,
  } as CgTransferRow];
};

async function transfers(ctx: Ctx, tool: string, addr: string, params: Record<string, string | number>, pages = 3, critical = true): Promise<CgTransferRow[] | null> {
  const t = runNow(), from = Number(params.from ?? t - 7 * DAY), to = Number(params.to ?? t);
  const single = Number(params.per_page ?? PAGE) <= 1;
  const rows: CgTransferRow[] = [];
  let token: string | undefined;
  for (let p = 0; p < (single ? 1 : pages * PAGE_RATIO); p++) {
    const direction = String(params.direction ?? "any"), limit = single ? 1 : PAGE;
    const r = await call<{ data: Row[]; paginationToken?: string | null }>(ctx, tool, "getTransfersByAddress",
      [addr, { direction, limit, sortOrder: "desc", commitment: "confirmed", filters: { blockTime: { gte: from, lte: to } }, ...(token ? { paginationToken: token } : {}) }],
      { address: addr, direction, from, to, limit, page: p });
    if (!r) { if (p > 0 && critical) ctx.paginationComplete = false; return p > 0 ? rows : null; }
    rows.push(...(r.data ?? []).flatMap(toRow(addr)));
    token = r.paginationToken ?? undefined;
    if (!token || single || (r.data ?? []).length < limit) return rows;
  }
  if (critical) ctx.paginationComplete = false;
  return rows;
}

/** The very first transfer: the age of an address in one call, however old it is. */
async function firstTransfer(ctx: Ctx, tool: string, addr: string): Promise<CgTransferRow[] | null> {
  const r = await call<{ data: Row[] }>(ctx, tool, "getTransfersByAddress", [addr, { direction: "any", limit: 10, sortOrder: "asc", commitment: "confirmed" }], { address: addr, sortOrder: "asc", limit: 10 });
  return r ? (r.data ?? []).flatMap(toRow(addr)).slice(0, 1) : null;
}

/**
 * The life of an address: its newest transfers and, when there are more, its oldest ones. Dust, tokens without a price
 * and newly minted tokens stay in, because that is where the warning signs are.
 */
async function life(ctx: Ctx, tool: string, addr: string, pages: number, oldest: boolean): Promise<{ rows: LifeRow[]; transfers: CgTransferRow[]; whole: boolean; since: number } | null> {
  const raw: Row[] = [];
  let token: string | undefined, whole = false;
  const page = (sortOrder: "asc" | "desc", p: number) => call<{ data: Row[]; paginationToken?: string | null }>(ctx, tool, "getTransfersByAddress",
    [addr, { direction: "any", limit: PAGE, sortOrder, commitment: "confirmed", filters: { blockTime: { lte: runNow() } }, ...(token ? { paginationToken: token } : {}) }], { address: addr, sortOrder, limit: PAGE, page: p });
  for (let p = 0; p < pages && !whole; p++) {
    const r = await page("desc", p);
    if (!r) return null;
    raw.push(...(r.data ?? []));
    token = r.paginationToken ?? undefined;
    whole = !token || (r.data ?? []).length < PAGE;
  }
  // from here on nothing is missing up to now; between the oldest page and this moment there may be a gap
  const since = whole ? 0 : Math.min(...raw.map((x) => x.blockTime ?? Infinity)) + 1;
  if (!whole && oldest) {
    token = undefined;
    const r = await page("asc", 0);
    if (!r) return null;
    whole = (r.data ?? []).some((x) => (x.blockTime ?? 0) >= since);
    raw.push(...(r.data ?? []));
  }
  const mints = raw.map((r) => (r.mint === NATIVE ? WSOL : r.mint));
  const px = await assetInfo(ctx, mints);
  const rows = raw.filter((r) => r.blockTime).map((r): LifeRow => {
    const mint = r.mint === NATIVE ? WSOL : r.mint, amount = Number(r.uiAmount ?? Number(r.amount) / 10 ** r.decimals);
    const price = SYMBOLS[mint] && SYMBOLS[mint] !== "SOL" ? 1 : px.get(mint)?.priceUsd ?? 0;
    return { tx: r.signature, ts: r.blockTime!, kind: r.type, from: r.fromUserAccount, to: r.toUserAccount, mint, amount, usd: amount * price };
  });
  return { rows, transfers: raw.flatMap(toRow(addr)), whole, since: whole ? 0 : since };
}

async function balances(ctx: Ctx, addr: string) {
  const r = await call<{ items?: any[]; nativeBalance?: { total_price?: number } }>(ctx, "balances", "searchAssets",
    { ownerAddress: addr, tokenType: "fungible", limit: 1000, displayOptions: { showNativeBalance: true } }, { address: addr });
  if (!r) return null;
  const usd = (r.items ?? []).reduce((a, i) => a + (Number(i.token_info?.price_info?.total_price) || 0), Number(r.nativeBalance?.total_price) || 0);
  return { totalValueUsd: usd, updatedAt: runNow() }; // read from the chain just now
}

/** Swaps of the last day: transactions in which the wallet both paid and received. */
async function trades(ctx: Ctx, addr: string) {
  const t = runNow(), rows = await transfers(ctx, "trades", addr, { from: t - DAY, to: t }, 1, false);
  if (!rows) return null;
  const dirs = new Map<string, Set<string>>();
  for (const r of rows) dirs.set(r.tx_hash, (dirs.get(r.tx_hash) ?? new Set()).add(r.direction));
  return [...dirs].filter(([, d]) => d.size === 2).map(([tx_hash]) => ({ tx_hash }));
}

export interface AssetInfo { symbol?: string; name?: string; logo?: string; priceUsd: number | null }
const cache = new Map<string, { at: number; v: AssetInfo }>();
/** Name, icon and USD price of mints; a token without a price has none (it is never guessed). */
export async function assetInfo(ctx: Ctx, mints: string[]): Promise<Map<string, AssetInfo>> {
  const out = new Map<string, AssetInfo>(), need: string[] = [];
  for (const m of new Set(mints)) { const c = cache.get(m); if (c && now() - c.at < 300) out.set(m, c.v); else need.push(m); }
  if (!need.length) return out;
  const r = await call<any[]>(ctx, "token_price", "getAssetBatch", { ids: need.slice(0, 1000).sort() }, { mints: need.length });
  for (const a of r ?? []) {
    if (!a?.id) continue;
    const logo = a.content?.links?.image, meta = a.content?.metadata ?? {}, price = Number(a.token_info?.price_info?.price_per_token);
    const v: AssetInfo = {
      symbol: a.token_info?.symbol ?? meta.symbol, name: meta.name, priceUsd: Number.isFinite(price) && price > 0 ? price : null,
      ...(typeof logo === "string" && /^https:\/\//.test(logo) ? { logo } : {}),
    };
    cache.set(a.id, { at: now(), v }); out.set(a.id, v);
  }
  return out;
}

export const heliusSources: SourcesApi = {
  id: "helius", label: "Helius",
  historyStart: 1584316800, // Solana's first block, 16 March 2020
  budgetFactor: PAGE_RATIO,
  transfers, firstTransfer, life, balances, trades, rpcAge, freshCanary,
  async normalise(ctx, subject, rows) {
    const px: Record<string, number> = {};
    try {
      for (const [m, a] of await assetInfo(ctx, rows.map((r) => r.token_address))) if (a.priceUsd !== null) px[m] = a.priceUsd;
    } catch { ctx.allCgOk = false; } // out of budget: without prices real payments would be dropped as dust
    const n = toTransfers(subject, rows, (a) => ({ owner: a, mapped: true }), px);
    return { ...n, transfers: n.transfers.filter((t) => t.usd >= MIN_USD) };
  },
};
