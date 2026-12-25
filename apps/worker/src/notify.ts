// Notifications to the Telegram bot. The payload carries the linked chats so the bot needs no extra lookup;
// nothing is sent when no chat is linked.
//  - Node: fire-and-forget POST to the bot process (apps/bot, /notify).
//  - Cloudflare: the bot lives inside the worker, so a sink delivers in-process (setNotifySink).

import type { FlightStatus } from "@airlock/shared";
import { flights, telegram } from "./db.js";
import { BOT_INTERNAL_URL, INTERNAL_SECRET } from "./env.js";

export type NotifyBody = Record<string, unknown> & { owner: string; pending: string };

let sink: ((body: NotifyBody) => Promise<void>) | null = null;
export function setNotifySink(f: (body: NotifyBody) => Promise<void>) { sink = f; }

const inflight = new Set<Promise<unknown>>();
/** Wait for notifications that were started without await (a Durable Object invocation must not end before they are sent). */
export const flushNotifications = async () => { await Promise.allSettled([...inflight]); };

export async function notifyBot(payload: NotifyBody) {
  const p = (async () => {
    try {
      const chats = telegram.chatsFor(payload.owner);
      if (!chats.length) return;
      const f = flights.get(payload.pending);
      const body = { ...payload, chats, releaseTs: f?.releaseTs ?? null, label: f?.label ?? null, status: f?.status ?? null };
      if (sink) return await sink(body);
      await fetch(`${BOT_INTERNAL_URL}/notify`, {
        method: "POST", headers: { "content-type": "application/json", "x-internal-secret": INTERNAL_SECRET }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
      });
    } catch { /* fire-and-forget */ }
  })();
  inflight.add(p);
  void p.finally(() => inflight.delete(p));
  await p;
}

const sent = new Set<string>();
/** The flight turned out to be still on the way: its real end must be announced again. */
export function forgetNotified(pending: string) { for (const s of ["landed", "returned", "cancelled"]) sent.delete(`${pending}:${s}`); }
/** A flight left the air (landed / returned / cancelled). Deduped per process. */
export function notifyStatus(pending: string, status: FlightStatus, tx?: string | null) {
  if (status === "in_air") return;
  const key = `${pending}:${status}`;
  if (sent.has(key)) return;
  sent.add(key);
  const f = flights.get(pending);
  if (!f) return;
  void notifyBot({ type: status, pending, owner: f.owner, recipient: f.recipient, amount: f.amount, symbol: f.symbol, tx: tx ?? null, fromLane: !!f.fromLane });
}
