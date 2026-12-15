// Crank: every 60 s release() every in-air flight whose release_ts ≤ now (signed and paid by CRANK; anyone could).
// Hourly re-evaluation at minute :07 of in-air flights (≤6 CoinGecko calls each).

import { PublicKey } from "@solana/web3.js";
import { isNativeMint, ixCreateAtaIdempotent, ixRelease } from "@airlock/shared";
import { flights, now, radio } from "./db.js";
import { CRANK, PROGRAM_ID } from "./env.js";
import { chainNow, explainTxError, fetchPending, sendTx } from "./chain.js";
import { enqueue } from "./agent.js";
import { resolveClosed } from "./listener.js";
import { notifyStatus } from "./notify.js";
import { remaining } from "./runtime.js";

export async function crankOnce(): Promise<{ released: string[]; failed: string[] }> {
  const released: string[] = [], failed: string[] = [];
  if (!CRANK) return { released, failed };
  const t = await chainNow();
  for (const f of flights.inAir()) {
    if (f.releaseTs > t) continue;
    if (remaining() < 10) break; // out of outgoing requests for this invocation (Cloudflare): the rest waits for the next tick
    const acc = await fetchPending(f.pending).catch(() => null);
    if (!acc) {
      const { status, sig } = await resolveClosed(f.pending);
      flights.setStatus(f.pending, status, sig ?? undefined);
      notifyStatus(f.pending, status, sig);
      continue;
    }
    if (acc.releaseTs > t) { flights.setRelease(f.pending, acc.releaseTs); continue; }
    try {
      const mint = new PublicKey(f.mint), recipient = new PublicKey(f.recipient);
      const sig = await sendTx([
        // tokens land in the recipient's token account (made here if they closed it); SOL goes to the wallet itself
        ...(isNativeMint(mint) ? [] : [ixCreateAtaIdempotent(CRANK.publicKey, recipient, mint)]),
        ixRelease(PROGRAM_ID, { cranker: CRANK.publicKey, vault: new PublicKey(f.vault), owner: new PublicKey(f.owner), pending: new PublicKey(f.pending), recipient, mint }),
      ], [CRANK]);
      flights.setStatus(f.pending, "landed", sig);
      notifyStatus(f.pending, "landed", sig);
      radio.push({ pending: f.pending, ts: now(), kind: "tx", text: `Landed: released to the recipient · tx ${sig.slice(0, 8)}…`, meta: { sig, action: "release" } });
      released.push(f.pending);
    } catch (e) {
      const why = explainTxError(e);
      failed.push(f.pending);
      if (why !== "TooEarly") radio.push({ pending: f.pending, ts: now(), kind: "error", text: `Release failed: ${why}` });
    }
  }
  return { released, failed };
}

export function recheckAll(): number {
  let n = 0;
  const t = now();
  for (const f of flights.inAir()) if (f.releaseTs > t && enqueue(f.pending, "recheck")) n++;
  return n;
}

export function startCrank(): () => void {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try { await crankOnce(); } catch (e) { console.warn("[crank]", (e as Error).message); } finally { busy = false; }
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
