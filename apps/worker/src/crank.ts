// Crank: every 60 s release() every in-air flight whose release_ts ≤ now (signed and paid by CRANK; anyone could).
// Hourly re-evaluation at minute :07 of in-air flights (≤6 CoinGecko calls each), plus evaluations planned for a moment.

import { PublicKey } from "@solana/web3.js";
import { isNativeMint, ixCreateAtaIdempotent, ixRelease } from "@airlock/shared";
import { flights, now, radio, retry } from "./db.js";
import { CRANK, HEARTBEAT_URL, PROGRAM_ID } from "./env.js";
import { chainNow, explainTxError, fetchPending, isForeignVault, isRejected, knownForeign, sendTx } from "./chain.js";
import { enqueue } from "./agent.js";
import { recordEnd, settleClosed } from "./listener.js";
import { announceLaneSend, openLanes } from "./lanes.js";
import { heartbeat, mark } from "./health.js";
import { remaining } from "./runtime.js";

/** Confirmation polls per release; a slower one is settled from the chain on the next tick. */
const POLLS = 8;
/** Outgoing requests one release may need: vault, account, blockhash, send, polls, and a notification or two. */
export const RELEASE_COST = 4 + POLLS + 2;
/** A release the program keeps refusing (e.g. a frozen recipient account) is retried at least this often. */
const RETRY_MAX_SECS = 15 * 60;
/** The crank wallet itself cannot pay: every release would fail the same way. */
const isBroke = (e: unknown, why: string) => why === "fee payer has no SOL"
  || /insufficient (funds for fee|lamports)|InsufficientFundsForFee|account \(0\) with insufficient funds for rent/i.test(String((e as Error)?.message ?? e));

export interface CrankResult { released: string[]; failed: string[]; /** why deliveries as a whole do not work, null = they do */ problem: string | null }

export async function crankOnce(): Promise<CrankResult> {
  const r: CrankResult = { released: [], failed: [], problem: null };
  if (!CRANK) return r;
  const t = await chainNow();
  const key = (f: { pending: string }) => `release:${f.pending}`;
  // the ones that keep failing go last, so they cannot hold up the others
  const due = flights.inAir()
    .filter((f) => f.releaseTs <= t && retry.due(key(f)) && retry.due(`closed:${f.pending}`))
    .sort((a, b) => retry.tries(key(a)) - retry.tries(key(b)) || a.releaseTs - b.releaseTs);
  let silent = 0;
  for (const f of due) {
    if (remaining() < RELEASE_COST) break; // out of outgoing requests for this invocation (Cloudflare): the rest waits for the next tick
    if (silent >= 3) break; // the RPC is down: no point in asking for every transfer
    let acc;
    try {
      if (await isForeignVault(f.vault)) continue;
      acc = await fetchPending(f.pending);
    } catch (e) {
      // no answer is not "the account is gone": the transfer stays on the way and is tried again
      silent++;
      r.problem = `Solana RPC did not answer: ${String((e as Error)?.message ?? e)}`;
      continue;
    }
    if (!acc) { await settleClosed(f.pending); continue; }
    if (acc.releaseTs > t) { flights.setRelease(f.pending, acc.releaseTs); continue; }
    try {
      const mint = new PublicKey(f.mint), recipient = new PublicKey(f.recipient);
      const sig = await sendTx([
        // tokens land in the recipient's token account (made here if they closed it); SOL goes to the wallet itself
        ...(isNativeMint(mint) ? [] : [ixCreateAtaIdempotent(CRANK.publicKey, recipient, mint)]),
        ixRelease(PROGRAM_ID, { cranker: CRANK.publicKey, vault: new PublicKey(f.vault), owner: new PublicKey(f.owner), pending: new PublicKey(f.pending), recipient, mint, rentTo: acc.rentTo }),
      ], [CRANK], POLLS);
      recordEnd(f.pending, "landed", sig, `Landed: released to the recipient · tx ${sig.slice(0, 8)}…`);
      r.released.push(f.pending);
    } catch (e) {
      const why = explainTxError(e);
      r.failed.push(f.pending);
      if (why === "TooEarly") continue;
      if (isBroke(e, why)) {
        r.problem = "the crank wallet has no SOL";
        if (retry.fail(key(f), why, 0)) radio.push({ pending: f.pending, ts: now(), kind: "error", text: `Release failed: ${why}` });
        break;
      }
      if (isRejected(e)) {
        if (retry.fail(key(f), why, RETRY_MAX_SECS)) radio.push({ pending: f.pending, ts: now(), kind: "error", text: `Release failed: ${why}` });
      } else {
        // not sent or not confirmed in time: the next tick finds out which
        r.problem = `release was not confirmed: ${why}`;
        console.warn(`[crank] ${f.pending.slice(0, 6)}: ${why}`);
      }
    }
  }
  return r;
}

/** One round of everything the crank wallet pays for: deposits become sends, due sends are delivered. */
export async function moveMoney(): Promise<string | null> {
  let problem: string | null = null;
  // leave room for one delivery: money that is due goes before money that has just arrived
  try { problem = (await openLanes(RELEASE_COST)).problem; } catch (e) { problem = `protected addresses were not read: ${(e as Error).message}`; }
  for (const f of flights.inAir()) if (f.fromLane) announceLaneSend(f.pending); // found by reconciliation, not by us
  return (await crankOnce()).problem ?? problem;
}

export function recheckAll(): number {
  let n = 0;
  const t = now();
  for (const f of flights.inAir()) if (f.releaseTs > t && !knownForeign(f.vault) && enqueue(f.pending, "recheck")) n++;
  return n;
}

/** Evaluations planned for a moment: the second look an automatic return needs, or a contact added after sending. */
export function recheckPlanned(t = now()): number {
  let n = 0;
  for (const f of flights.plannedBy(t)) {
    if (f.releaseTs <= t) { flights.clearPlan(f.pending); continue; }
    if (enqueue(f.pending, "recheck")) { flights.clearPlan(f.pending); n++; } // still busy: the plan stays for the next tick
  }
  return n;
}

export function startCrank(): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { mark("crank", await moveMoney()); } catch (e) { mark("crank", (e as Error).message); console.warn("[crank]", (e as Error).message); } finally { busy = false; }
    recheckPlanned();
    await heartbeat(HEARTBEAT_URL);
  };
  const id = setInterval(tick, Math.max(5, Number(process.env.CRANK_EVERY_SECS ?? 60)) * 1000);
  setTimeout(tick, 5_000);
  // hourly re-evaluation at minute :07
  let lastHour = -1;
  const hourly = setInterval(() => {
    const d = new Date();
    if (d.getUTCMinutes() === 7 && d.getUTCHours() !== lastHour) {
      lastHour = d.getUTCHours();
      const n = recheckAll();
      if (n) console.log(`[crank] hourly re-evaluation queued for ${n} flight(s)`);
    }
  }, 20_000);
  return () => { clearInterval(id); clearInterval(hourly); };
}
