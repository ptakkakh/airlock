// Turns a worker notification into messages for the linked chats. No network of its own: the caller supplies
// `send` (grammY, a dry run, or the Cloudflare worker), so this file runs everywhere.

import { formatNotify, parseLang, type ChatRef, type Message, type Notify } from "./format.js";

/** Sends one message; returns false when it could not be delivered. */
export type Send = (chatId: string, m: Message) => Promise<boolean>;

export interface ServerDeps {
  secret: string;
  webAppUrl: string;
  /** null = bot disabled (no token and no dry run): /notify answers delivered:0. */
  send: Send | null;
  lookupChats(owner: string): Promise<ChatRef[]>;
  status(): Record<string, unknown>;
}

export async function handleNotify(n: Notify, d: ServerDeps): Promise<{ ok: true; delivered: number; skipped?: string }> {
  if (!d.send) return { ok: true, delivered: 0, skipped: "bot disabled" };
  if (!n || typeof n !== "object" || typeof n.owner !== "string" || typeof n.pending !== "string") return { ok: true, delivered: 0, skipped: "bad payload" };
  if (!formatNotify(n, "pl", d.webAppUrl)) return { ok: true, delivered: 0, skipped: `unknown type ${String((n as { type?: unknown }).type)}` };
  const chats = Array.isArray(n.chats) ? n.chats : await d.lookupChats(n.owner).catch(() => []);
  let delivered = 0;
  for (const c of chats) {
    const m = formatNotify(n, parseLang(c.lang) ?? "pl", d.webAppUrl)!;
    if (await d.send(String(c.chatId), m).catch(() => false)) delivered++;
  }
  return { ok: true, delivered };
}

