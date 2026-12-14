// Fire-and-forget notifications to the Telegram bot (apps/bot, POST /notify).
// Payload carries the linked chats so the bot needs no extra lookup; nothing is sent when no chat is linked.

import type { FlightStatus } from "@airlock/shared";
import { flights, telegram } from "./db.js";
import { BOT_INTERNAL_URL, INTERNAL_SECRET } from "./env.js";

export async function notifyBot(payload: Record<string, unknown> & { owner: string; pending: string }) {
  try {
    const chats = telegram.chatsFor(payload.owner);
    if (!chats.length) return;
    const f = flights.get(payload.pending);
    const body = { ...payload, chats, releaseTs: f?.releaseTs ?? null, label: f?.label ?? null, status: f?.status ?? null };
    await fetch(`${BOT_INTERNAL_URL}/notify`, {
      method: "POST", headers: { "content-type": "application/json", "x-internal-secret": INTERNAL_SECRET }, body: JSON.stringify(body), signal: AbortSignal.timeout(3000),
    });
  } catch { /* fire-and-forget */ }
}

const sent = new Set<string>();
/** A flight left the air (landed / returned / cancelled). Deduped per process. */
export function notifyStatus(pending: string, status: FlightStatus, tx?: string | null) {
  if (status === "in_air") return;
  const key = `${pending}:${status}`;
  if (sent.has(key)) return;
  sent.add(key);
  const f = flights.get(pending);
  if (!f) return;
  void notifyBot({ type: status, pending, owner: f.owner, recipient: f.recipient, amount: f.amount, symbol: f.symbol, tx: tx ?? null });
}
