// Read-only sampler (SPEC §5.6): pick recent real mainnet USDC recipients, run the same investigation and gates
// WITHOUT signing anything, store decision + hypothesis in the `sampler` table (served by GET /radar).
// Off unless SAMPLER=1 and a CoinGecko key exists (saves credits).

import { type ParsedTransactionWithMeta } from "@solana/web3.js";
import { DAY, evaluate } from "@airlock/shared";
import { db, now } from "./db.js";
import { COINGECKO_API_KEY, MAINNET_USDC, SAMPLER_ENABLED, SAMPLER_EVERY_MIN, SAMPLER_PER_RUN } from "./env.js";
import { dataConn } from "./sources.js";
import { investigate, type SourcesApi } from "./investigator.js";

/** A clean USDC transfer between exactly two owners: returns the receiving owner. */
export function cleanRecipient(tx: ParsedTransactionWithMeta | null): string | null {
  if (!tx?.meta || tx.meta.err) return null;
  const usdc = MAINNET_USDC.toBase58();
  const pre = tx.meta.preTokenBalances ?? [], post = tx.meta.postTokenBalances ?? [];
  if ([...pre, ...post].some((b) => b.mint !== usdc)) return null; // other mints involved (swap etc.)
  const delta = new Map<string, bigint>();
  for (const b of post) if (b.owner) delta.set(b.owner, (delta.get(b.owner) ?? 0n) + BigInt(b.uiTokenAmount.amount));
  for (const b of pre) if (b.owner) delta.set(b.owner, (delta.get(b.owner) ?? 0n) - BigInt(b.uiTokenAmount.amount));
  const changed = [...delta.entries()].filter(([, d]) => d !== 0n);
  if (changed.length !== 2) return null;
  const recv = changed.find(([, d]) => d > 0n);
  return recv ? recv[0] : null;
}

export async function collectRecipients(n = 20): Promise<string[]> {
  const sigs = await dataConn.getSignaturesForAddress(MAINNET_USDC, { limit: 200 }, "confirmed");
  const pick = sigs.filter((s) => !s.err).sort(() => Math.random() - 0.5).slice(0, n);
  const out: string[] = [];
  for (const s of pick) {
    try {
      const tx = await dataConn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      const r = cleanRecipient(tx);
      if (r) { out.push(r); db.prepare("INSERT OR IGNORE INTO sampler (recipient, seen_at) VALUES (?,?)").run(r, now()); }
    } catch { /* rate limits on public RPC: skip */ }
  }
  return out;
}

export async function evaluateSample(recipient: string, sources?: SourcesApi) {
  const t = now();
  // synthetic flight: a person payment created now, floor 10 min, max 24 h — nothing is signed
  const inv = await investigate(
    { pending: `sampler:${recipient}`, recipient, isSelf: false, kind: 0, createdTs: t, floorTs: t + 600, maxTs: t + DAY, releaseTs: t + DAY, contact: null, previousR1PassTs: null },
    { mode: "full", llm: false, sources },
  );
  const g = evaluate(inv.obs);
  db.prepare("INSERT INTO sampler (recipient, seen_at, decision, hypothesis, evaluated_at) VALUES (?,?,?,?,?) ON CONFLICT(recipient) DO UPDATE SET decision=excluded.decision, hypothesis=excluded.hypothesis, evaluated_at=excluded.evaluated_at")
    .run(recipient, t, g.decision, g.hypothesis, t);
  return g;
}

export async function samplerOnce() {
  await collectRecipients();
  const todo = db.prepare("SELECT recipient FROM sampler WHERE decision IS NULL ORDER BY seen_at DESC LIMIT ?").all(SAMPLER_PER_RUN) as { recipient: string }[];
  for (const { recipient } of todo) {
    try {
      const g = await evaluateSample(recipient);
      console.log(`[sampler] ${recipient.slice(0, 6)}… → ${g.decision} (${g.hypothesis})`);
    } catch (e) { console.warn("[sampler]", (e as Error).message); }
  }
}

export const samplerWanted = () => SAMPLER_ENABLED && !!COINGECKO_API_KEY;

export function startSampler(): (() => void) | null {
  if (!samplerWanted()) return null;
  let busy = false;
  const tick = async () => { if (busy) return; busy = true; try { await samplerOnce(); } finally { busy = false; } };
  void tick();
  const id = setInterval(tick, Math.max(5, SAMPLER_EVERY_MIN) * 60_000);
  return () => clearInterval(id);
}
