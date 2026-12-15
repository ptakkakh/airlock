// Listener: program logs (PendingCreated / WindowChanged / Refunded / Released) + a getProgramAccounts
// reconciliation every 30 s so nothing is missed. New flights are queued for investigation.

import { PublicKey } from "@solana/web3.js";
import { decodePending, eventsFromLogs, PENDING_SIZE, type FlightStatus } from "@airlock/shared";
import { flights, now, radio } from "./db.js";
import { PROGRAM_ID } from "./env.js";
import { conn, fetchPending, pendingToFlight } from "./chain.js";
import { enqueue } from "./agent.js";
import { tokenMeta } from "./tokens.js";
import { notifyStatus } from "./notify.js";
import { remaining } from "./runtime.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Insert/refresh a flight from its on-chain account. Returns true when it was new. */
export async function upsertFromChain(pending: string, sig?: string): Promise<{ found: boolean; isNew: boolean }> {
  const acc = await fetchPending(pending);
  if (!acc) return { found: false, isNew: false };
  const isNew = !flights.raw(pending);
  const f = pendingToFlight(pending, acc, await tokenMeta(acc.mint.toBase58()));
  flights.upsert({ ...f, lastTx: sig ?? null });
  if (isNew) {
    radio.push({ pending, ts: now(), kind: "thought", text: `New transfer: ${f.amount} ${f.symbol} → ${acc.recipientOwner.toBase58().slice(0, 4)}…${acc.recipientOwner.toBase58().slice(-4)}${acc.isSelf ? " (withdrawal to yourself — always held to the maximum)" : ""}.` });
    enqueue(pending, "full");
  }
  return { found: true, isNew };
}

/** Status of a flight whose account is gone: look for Released/Refunded in its last transactions. */
export async function resolveClosed(pending: string): Promise<{ status: FlightStatus; sig: string | null }> {
  try {
    const sigs = await conn.getSignaturesForAddress(new PublicKey(pending), { limit: 10 }, "confirmed");
    for (const s of sigs) {
      if (s.err) continue;
      const tx = await conn.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      for (const ev of eventsFromLogs(tx?.meta?.logMessages ?? [])) {
        if (ev.name === "Released" && ev.pending.toBase58() === pending) return { status: "landed", sig: s.signature };
        if (ev.name === "Refunded" && ev.pending.toBase58() === pending) return { status: ev.by === 2 ? "returned" : "cancelled", sig: s.signature };
      }
    }
  } catch { /* fall through */ }
  const f = flights.get(pending);
  return { status: f && now() >= f.releaseTs ? "landed" : "cancelled", sig: null };
}

export async function handleLogs(logs: string[], signature: string) {
  for (const ev of eventsFromLogs(logs)) {
    const pending = "pending" in ev ? ev.pending.toBase58() : null;
    if (!pending) continue;
    switch (ev.name) {
      case "PendingCreated":
        // the account may not be visible at the same commitment yet
        for (let i = 0; i < 5; i++) { if ((await upsertFromChain(pending, signature)).found) break; await sleep(800); }
        break;
      case "WindowChanged":
        if (flights.raw(pending)) flights.setRelease(pending, ev.newTs, signature);
        break;
      case "Refunded":
        if (flights.raw(pending)?.status === "in_air") {
          // by: 0 = owner, 1 = guard (Telegram cancel), 2 = agent
          flights.setStatus(pending, ev.by === 2 ? "returned" : "cancelled", signature);
          notifyStatus(pending, ev.by === 2 ? "returned" : "cancelled", signature);
          radio.push({ pending, ts: now(), kind: "tx", text: ev.by === 2 ? "Returned to Airlock by the agent." : "Cancelled by the sender — money back in Airlock.", meta: { sig: signature } });
        }
        break;
      case "Released":
        if (flights.raw(pending)?.status === "in_air") {
          flights.setStatus(pending, "landed", signature);
          notifyStatus(pending, "landed", signature);
          radio.push({ pending, ts: now(), kind: "tx", text: "Landed: funds delivered to the recipient.", meta: { sig: signature } });
        }
        break;
    }
  }
}

/** Full reconciliation with the chain. */
export async function reconcile() {
  const accs = await conn.getProgramAccounts(PROGRAM_ID, { commitment: "confirmed", filters: [{ dataSize: PENDING_SIZE }] });
  const live = new Set<string>();
  let complete = true;
  for (const { pubkey, account } of accs) {
    live.add(pubkey.toBase58());
    const pending = pubkey.toBase58();
    let acc;
    try { acc = decodePending(account.data); } catch { continue; }
    const row = flights.raw(pending);
    if (!row) {
      if (remaining() < 15) { complete = false; continue; } // out of outgoing requests: pick it up next time
      flights.upsert(pendingToFlight(pending, acc, await tokenMeta(acc.mint.toBase58())));
      radio.push({ pending, ts: now(), kind: "thought", text: "Flight picked up by reconciliation." });
      enqueue(pending, "full");
    } else if (row.release_ts !== acc.releaseTs) {
      flights.setRelease(pending, acc.releaseTs);
    }
  }
  if (!complete) return;
  for (const f of flights.inAir()) {
    if (live.has(f.pending)) continue;
    if (remaining() < 15) break;
    const { status, sig } = await resolveClosed(f.pending);
    flights.setStatus(f.pending, status, sig ?? undefined);
    notifyStatus(f.pending, status, sig);
  }
}

export function startListener(): () => void {
  let subId: number | null = null;
  try {
    subId = conn.onLogs(PROGRAM_ID, (l) => { if (!l.err) void handleLogs(l.logs, l.signature).catch((e) => console.error("[listener]", e)); }, "confirmed");
  } catch (e) {
    console.warn("[listener] logs subscription failed, relying on reconciliation:", (e as Error).message);
  }
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await reconcile(); } catch (e) { console.warn("[listener] reconcile failed:", (e as Error).message); } finally { busy = false; }
  };
  void tick();
  const id = setInterval(tick, 30_000);
  return () => { clearInterval(id); if (subId !== null) void conn.removeOnLogsListener(subId).catch(() => {}); };
}
