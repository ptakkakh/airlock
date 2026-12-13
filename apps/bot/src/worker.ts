// Client for the worker: public GET /flights and the internal /internal/telegram/* routes (x-internal-secret).

import type { ChatRef, FlightLite, Lang } from "./format.js";

export type ClaimReply = { ok: true; owner: string } | { ok: false; error: "unknown" | "used" | "expired" | "down" };

export function workerClient(base: string, secret: string) {
  const url = (p: string) => `${base.replace(/\/+$/, "")}${p}`;
  const headers = { "content-type": "application/json", "x-internal-secret": secret };
  const get = async <T>(p: string): Promise<T> => {
    const r = await fetch(url(p), { headers, signal: AbortSignal.timeout(5000) });
    if (!r.ok) throw new Error(`worker ${p.split("?")[0]} → ${r.status}`);
    return (await r.json()) as T;
  };
  const post = async (p: string, body: unknown) => fetch(url(p), { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });

  return {
    async claim(code: string, chatId: string, lang: Lang): Promise<ClaimReply> {
      try {
        const r = await post("/internal/telegram/claim", { code, chatId, lang });
        const b = (await r.json().catch(() => ({}))) as { ok?: boolean; owner?: string; error?: string };
        if (b.ok && b.owner) return { ok: true, owner: b.owner };
        return { ok: false, error: b.error === "used" || b.error === "expired" ? b.error : r.status >= 500 || r.status === 403 ? "down" : "unknown" };
      } catch { return { ok: false, error: "down" }; }
    },
    chats: (owner: string) => get<ChatRef[]>(`/internal/telegram/chats?owner=${encodeURIComponent(owner)}`),
    chat: (chatId: string) => get<{ owners: string[]; lang: Lang | null }>(`/internal/telegram/chat/${encodeURIComponent(chatId)}`),
    async setLang(chatId: string, lang: Lang) { const r = await post("/internal/telegram/lang", { chatId, lang }); if (!r.ok) throw new Error(`lang → ${r.status}`); },
    async unlink(chatId: string): Promise<number> { const r = await post("/internal/telegram/unlink", { chatId }); if (!r.ok) throw new Error(`unlink → ${r.status}`); return ((await r.json()) as { removed: number }).removed; },
    flights: (owner: string) => get<FlightLite[]>(`/flights?owner=${encodeURIComponent(owner)}`),
  };
}
export type WorkerClient = ReturnType<typeof workerClient>;
