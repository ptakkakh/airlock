// Listener: program logs (PendingCreated / WindowChanged / Refunded / Released) + a getProgramAccounts
// reconciliation every 30 s so nothing is missed. New flights are queued for investigation.

import { PublicKey } from "@solana/web3.js";
import { decodePending, eventsFromLogs, PENDING_FILTER, type FlightStatus, type PendingAccount } from "@airlock/shared";
import { flights, lanes, now, radio, retry } from "./db.js";
import { PROGRAM_ID } from "./env.js";
import { conn, fetchPending, isForeignVault, knownForeign, pendingToFlight, txLogs } from "./chain.js";
import { enqueue } from "./agent.js";
import { tokenMeta } from "./tokens.js";
import { forgetNotified, notifyStatus } from "./notify.js";
import { mark } from "./health.js";
import { remaining } from "./runtime.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Transactions looked at to find out how a transfer ended. */
const SCAN = 8;
/** A lagging RPC node can still show an account for a moment after it was closed. */
const RESTORE_AFTER_SECS = 120;

/** A send that came through a protected address carries the name the owner gave that address. */
function nameFromLane(pending: string, acc: PendingAccount) {
  if (!acc.fromLane) return;
  const label = lanes.labelFor(acc.vault.toBase58(), acc.recipientOwner.toBase58(), acc.kind);
  if (label) flights.setLabel(pending, label, null);
}

/** Insert/refresh a flight from its on-chain account. Transfers of vaults with another agent are left alone. */
export async function upsertFromChain(pending: string, sig?: string): Promise<{ found: boolean; isNew: boolean; foreign?: boolean }> {
  const acc = await fetchPending(pending);
  if (!acc) return { found: false, isNew: false };
  const isNew = !flights.raw(pending);
  if (isNew && (await isForeignVault(acc.vault.toBase58()))) return { found: true, isNew: false, foreign: true };
  const f = pendingToFlight(pending, acc, await tokenMeta(acc.mint.toBase58()));
  flights.upsert({ ...f, lastTx: sig ?? null });
  if (isNew) {
    nameFromLane(pending, acc);
    radio.push({ pending, ts: now(), kind: "thought", text: `New transfer: ${f.amount} ${f.symbol} → ${acc.recipientOwner.toBase58().slice(0, 4)}…${acc.recipientOwner.toBase58().slice(-4)}${acc.isSelf ? " (withdrawal to yourself — always held to the maximum)" : ""}.` });
    enqueue(pending, "full");
  }
  return { found: true, isNew };
}

/** A transfer ended: status, notification and a line in its log, once. */
export function recordEnd(pending: string, status: Exclude<FlightStatus, "in_air">, sig: string, text?: string): void {
  if (flights.raw(pending)?.status !== "in_air") return; // the log subscription or another loop was faster
  const home = flights.get(pending)?.fromLane ? "the sender's wallet" : "Airlock";
  retry.clear(`release:${pending}`); retry.clear(`closed:${pending}`);
  flights.clearPlan(pending);
  flights.setStatus(pending, status, sig);
  notifyStatus(pending, status, sig);
  radio.push({
    pending, ts: now(), kind: "tx", meta: { sig, action: status === "landed" ? "release" : status === "returned" ? "refund" : "cancel" },
    text: text ?? (status === "landed" ? "Landed: funds delivered to the recipient." : status === "returned" ? `Returned to ${home} by the agent.` : `Cancelled by the sender — money back in ${home}.`),
  });
}

/**
 * How a transfer whose account is gone ended, read from the Released/Refunded event of its last transactions.
 * null = no such event found (yet). Throws when the RPC does not answer.
 */
export async function resolveClosed(pending: string): Promise<{ status: Exclude<FlightStatus, "in_air">; sig: string } | null> {
  const sigs = await conn.getSignaturesForAddress(new PublicKey(pending), { limit: SCAN }, "confirmed");
  for (const s of sigs) {
    if (s.err) continue;
    for (const ev of eventsFromLogs(await txLogs(s.signature))) {
      if (ev.name === "Released" && ev.pending.toBase58() === pending) return { status: "landed", sig: s.signature };
      // by: 0 = owner, 1 = guard (Telegram cancel), 2 = agent
      if (ev.name === "Refunded" && ev.pending.toBase58() === pending) return { status: ev.by === 2 ? "returned" : "cancelled", sig: s.signature };
    }
  }
  return null;
}

/**
 * The account of a transfer is gone. Its end is recorded only when an event on the chain proves it; a guess would
 * tell people their money arrived when it did not. Otherwise it stays on the way and is looked up again later.
 */
export async function settleClosed(pending: string): Promise<"ended" | "unknown" | "no-answer"> {
  let end;
  try { end = await resolveClosed(pending); } catch (e) {
    console.warn(`[listener] ${pending.slice(0, 6)}: could not read how it ended: ${(e as Error).message}`);
    return "no-answer";
  }
  if (!end) {
    if (retry.fail(`closed:${pending}`, "no event", 3600)) radio.push({ pending, ts: now(), kind: "thought", text: "The account of this transfer is closed; looking for the transaction that closed it." });
    return "unknown";
  }
  recordEnd(pending, end.status, end.sig);
  return "ended";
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
        // by: 0 = owner, 1 = guard (Telegram cancel), 2 = agent
        recordEnd(pending, ev.by === 2 ? "returned" : "cancelled", signature);
        break;
      case "Released":
        recordEnd(pending, "landed", signature);
        break;
    }
  }
}

/**
 * Full reconciliation with the chain. `reserve` = outgoing requests to leave for the rest of the invocation
 * (Cloudflare); what does not fit is picked up next time.
 */
export async function reconcile(reserve = 0): Promise<void> {
  const accs = await conn.getProgramAccounts(PROGRAM_ID, { commitment: "confirmed", filters: [PENDING_FILTER] });
  const live = new Set<string>();
  for (const { pubkey, account } of accs) {
    const pending = pubkey.toBase58();
    live.add(pending);
    let acc;
    try { acc = decodePending(account.data); } catch { continue; }
    const row = flights.raw(pending);
    if (!row) {
      const vault = acc.vault.toBase58();
      if (knownForeign(vault) || remaining() < reserve + 4) continue;
      try {
        if (await isForeignVault(vault)) continue;
        flights.upsert(pendingToFlight(pending, acc, await tokenMeta(acc.mint.toBase58())));
      } catch (e) { console.warn(`[listener] ${pending.slice(0, 6)}: ${(e as Error).message}`); continue; } // one unreadable transfer must not stop the others
      nameFromLane(pending, acc);
      radio.push({ pending, ts: now(), kind: "thought", text: "Flight picked up by reconciliation." });
      enqueue(pending, "full");
      continue;
    }
    if (row.status !== "in_air") {
      // we said it ended, but the money is still in its account; make sure with a second read before saying otherwise
      if (now() - row.updated_at < RESTORE_AFTER_SECS || remaining() < reserve + 1) continue;
      if (!(await fetchPending(pending).catch(() => null))) continue;
      flights.setStatus(pending, "in_air");
      forgetNotified(pending);
      radio.push({ pending, ts: now(), kind: "thought", text: "This transfer is still on the way: the money has not left Airlock yet." });
    }
    retry.clear(`closed:${pending}`);
    if (row.release_ts !== acc.releaseTs) flights.setRelease(pending, acc.releaseTs);
  }
  for (const f of flights.inAir()) {
    if (live.has(f.pending) || !retry.due(`closed:${f.pending}`)) continue;
    if (remaining() < reserve + SCAN + 1) break;
    if ((await settleClosed(f.pending)) === "no-answer") break;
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
    try { await reconcile(); mark("chain", null); } catch (e) { mark("chain", (e as Error).message); console.warn("[listener] reconcile failed:", (e as Error).message); } finally { busy = false; }
  };
  void tick();
  const id = setInterval(tick, 30_000);
  return () => { clearInterval(id); if (subId !== null) void conn.removeOnLogsListener(subId).catch(() => {}); };
}
