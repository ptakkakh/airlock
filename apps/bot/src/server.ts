// Internal HTTP server for the worker: POST /notify (x-internal-secret), GET /health.

import { createServer, type IncomingMessage, type Server } from "node:http";
import { checkSecret, formatNotify, parseLang, type ChatRef, type Message, type Notify } from "./format.js";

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

const readBody = (req: IncomingMessage, limit = 64 * 1024) =>
  new Promise<string>((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size > limit) { reject(new Error("too large")); req.destroy(); } else chunks.push(c); });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });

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

export function startServer(port: number, d: ServerDeps): Server {
  const srv = createServer(async (req, res) => {
    const json = (code: number, body: unknown) => { res.writeHead(code, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
    try {
      const path = (req.url ?? "/").split("?")[0];
      if (req.method === "GET" && path === "/health") return json(200, { ok: true, ...d.status() });
      if (req.method === "POST" && path === "/notify") {
        if (!checkSecret(req.headers["x-internal-secret"], d.secret)) return json(403, { ok: false, error: "forbidden" });
        let n: Notify;
        try { n = JSON.parse(await readBody(req)) as Notify; } catch { return json(400, { ok: false, error: "bad json" }); }
        return json(200, await handleNotify(n, d));
      }
      json(404, { ok: false, error: "not found" });
    } catch (e) {
      console.error("[bot http]", (e as Error).message);
      json(500, { ok: false, error: "internal" });
    }
  });
  srv.listen(port);
  return srv;
}
