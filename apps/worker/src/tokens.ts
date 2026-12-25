// What a mint is called and how many decimals it has. Known tokens come from the shared list; any other
// mint gets its decimals from the chain and, on mainnet, its name from CoinGecko. Cached in memory and SQLite.

import { PublicKey, type ParsedAccountData } from "@solana/web3.js";
import { knownToken, mainnetMintOf, tokenInfo, type TokenInfo } from "@airlock/shared";
import { CLUSTER, COINGECKO_API_KEY, DATA_SOURCE } from "./env.js";
import { assetInfo } from "./heliusSource.js";
import { conn } from "./chain.js";
import { kv } from "./db.js";
import { cg, newCtx, prices } from "./sources.js";

const mem = new Map<string, TokenInfo>();

function cached(mint: string): TokenInfo | null {
  const hit = mem.get(mint);
  if (hit) return hit;
  const raw = kv.get(`token:${mint}`);
  if (!raw) return null;
  try { const t = JSON.parse(raw) as TokenInfo; mem.set(mint, t); return t; } catch { return null; }
}

export async function tokenMeta(mint: string): Promise<TokenInfo> {
  const known = knownToken(CLUSTER, mint);
  if (known) return known;
  const hit = cached(mint);
  if (hit) return hit;
  let decimals: number | undefined;
  try {
    const info = await conn.getParsedAccountInfo(new PublicKey(mint), "confirmed");
    const d = (info.value?.data as ParsedAccountData | undefined)?.parsed?.info?.decimals;
    if (typeof d === "number") decimals = d;
  } catch { /* keep unknown */ }
  let t = tokenInfo(CLUSTER, mint, decimals);
  let named = false;
  // test-cluster mints are not indexed by CoinGecko; they keep the short address as their name
  if (CLUSTER === "mainnet-beta" && DATA_SOURCE === "helius") {
    try {
      const a = (await assetInfo(newCtx(1, 0, 8000), [mint])).get(mint);
      if (a?.symbol) { t = { ...t, symbol: a.symbol.slice(0, 12), name: (a.name ?? a.symbol).slice(0, 60), ...(a.logo ? { logo: a.logo } : {}) }; named = true; }
    } catch { /* unnamed for now */ }
  } else if (CLUSTER === "mainnet-beta" && COINGECKO_API_KEY) {
    try {
      const r = await cg<any>(newCtx(1, 0, 8000), "token_info", `/onchain/networks/solana/tokens/${mint}`);
      const a = r.body?.data?.attributes;
      if (a?.symbol) {
        // CoinGecko serves a "missing.png" placeholder for tokens without an icon; the app draws a letter instead
        const logo = typeof a.image_url === "string" && /^https:\/\//.test(a.image_url) && !/missing/i.test(a.image_url) ? a.image_url : undefined;
        t = { ...t, symbol: String(a.symbol).slice(0, 12), name: String(a.name ?? a.symbol).slice(0, 60), ...(logo ? { logo } : {}) };
        named = true;
      }
    } catch { /* unnamed for now */ }
  }
  if (decimals === undefined) return t; // the mint could not be read: try again next time
  mem.set(mint, t);
  if (named || CLUSTER !== "mainnet-beta") kv.set(`token:${mint}`, JSON.stringify(t));
  return t;
}

export interface TokenQuote extends TokenInfo { priceUsd: number | null }

/** Names, decimals and (when CoinGecko is configured) a USD price for each mint. */
export async function tokenQuotes(mints: string[]): Promise<TokenQuote[]> {
  const metas = await Promise.all(mints.map(tokenMeta));
  let px: Record<string, number> = {};
  const lookup = [...new Set(metas.filter((t) => !t.stable).map((t) => mainnetMintOf(CLUSTER, t.mint)))];
  if (DATA_SOURCE === "helius" && lookup.length) {
    try { for (const [m, a] of await assetInfo(newCtx(1, 0, 8000), lookup)) if (a.priceUsd !== null) px[m] = a.priceUsd; } catch { /* no prices */ }
  } else if (COINGECKO_API_KEY && lookup.length) {
    try { px = await prices(newCtx(1, 0, 8000), lookup); } catch { /* no prices */ }
  }
  return metas.map((t) => ({ ...t, priceUsd: t.stable ? 1 : px[mainnetMintOf(CLUSTER, t.mint)] ?? null }));
}
