// HTTP API consumed by apps/web/lib/api.ts (that file is the contract).

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { streamSSE } from "hono/streaming";
import { PublicKey } from "@solana/web3.js";
import { cleanLabel, laneMessage, telegramLinkMessage, transferDetailsMessage, type RadioLine } from "@airlock/shared";
import { db, evidenceStore, flights, kv, lanes, now, radio, telegram, type LaneRow } from "./db.js";
import { isChecked, type CheckRequest, type CheckResult } from "./check.js";
import { addLane } from "./lanes.js";
import { publicSettings, saveSettings, type SaveBody } from "./llm.js";
import { health } from "./health.js";
import { clientIp, RateLimiter } from "./ratelimit.js";
import { verifyOwnerOnce } from "./signed.js";
import { AGENT, ALLOWED_ORIGINS, CLUSTER, COINGECKO_API_KEY, CRANK, INTERNAL_SECRET, IS_TEST, PROGRAM_ID, RECHECK_MIN_SECS, TELEGRAM_BOT_USERNAME } from "./env.js";

export interface RadarSummary {
  generatedAt: number | null;
  total: number;
  early: number;
  half: number;
  full: number;
  wouldReturn: number;
  reviewedHonest: number;
  rows: { recipient: string; decision: string; hypothesis: string }[];
}

/** Side-effecting operations injected by main (tests pass stubs). */
export interface ApiDeps {
  enqueue(pending: string, mode: "full" | "recheck"): boolean;
  isBusy(pending: string): boolean;
  upsertFromChain(pending: string, sig?: string): Promise<{ found: boolean; isNew: boolean; foreign?: boolean }>;
  faucet(owner: PublicKey): Promise<{ ok: boolean; sig?: string }>;
  /** what the agent knows about an address before anything is sent */
  check?(o: CheckRequest): Promise<CheckResult>;
  /** names, decimals and USD prices of mints (the wallet shows tokens nobody hard-coded) */
  tokens?(mints: string[]): Promise<unknown[]>;
  status(): Record<string, unknown>;
  /** address of the connecting client when the platform knows it (Node socket); behind Cloudflare the cf-connecting-ip header is used */
  peer?(c: any): string | undefined;
  /** keep the faucet quotas in the database (a hosted worker is restarted often) instead of in memory */
  persistLimits?: boolean;
}

const isPk = (s: unknown): s is string => {
  if (typeof s !== "string" || s.length < 32 || s.length > 44) return false;
  try { new PublicKey(s); return true; } catch { return false; }
};
/** Constant-time check of the x-internal-secret header (worker <-> bot). An empty secret never matches. */
export function checkSecret(given: string | null | undefined, expected: string = INTERNAL_SECRET): boolean {
  if (!given || !expected) return false;
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(given), h(expected));
}
const isChatId = (s: unknown): s is string => typeof s === "string" && /^-?\d{1,20}$/.test(s);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function radarSummary(): RadarSummary {
  const rows = db.prepare("SELECT recipient, decision, hypothesis, evaluated_at, reviewed FROM sampler WHERE decision IS NOT NULL ORDER BY evaluated_at DESC").all() as any[];
  const count = (f: (d: string) => boolean) => rows.filter((r) => f(r.decision)).length;
  return {
    generatedAt: rows.length ? Math.max(...rows.map((r) => r.evaluated_at ?? 0)) : null,
    total: rows.length,
    early: count((d) => d === "shorten_floor"),
    half: count((d) => d === "half"),
    full: count((d) => d === "max" || d === "extend_max"),
    wouldReturn: count((d) => d === "refund" || d === "refund_pending"),
    reviewedHonest: rows.filter((r) => r.reviewed === "honest").length,
    rows: rows.slice(0, 200).map((r) => ({ recipient: r.recipient, decision: r.decision, hypothesis: r.hypothesis })),
  };
}

export function createApp(deps: ApiDeps) {
  const app = new Hono();
  const origins = ALLOWED_ORIGINS === "*" ? "*" : ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean);
  app.use("*", cors({ origin: origins, allowMethods: ["GET", "POST", "OPTIONS"], allowHeaders: ["content-type"] }));
  app.onError((e, c) => { console.error("[api]", e); return c.json({ error: String(e.message ?? e).slice(0, 200) }, 500); });

  const body = async (c: any): Promise<Record<string, unknown>> => { try { return (await c.req.json()) ?? {}; } catch { return {}; } };

  // 503 when the loops do not work, so that a plain uptime monitor notices it too
  app.get("/health", (c) => { const h = health(); return c.json({ ...h, cluster: CLUSTER, program: PROGRAM_ID.toBase58(), agent: AGENT?.publicKey.toBase58() ?? null, crank: CRANK?.publicKey.toBase58() ?? null, coingecko: !!COINGECKO_API_KEY, time: now(), ...deps.status() }, h.ok ? 200 : 503); });

  app.get("/flights", (c) => {
    const owner = c.req.query("owner");
    if (!isPk(owner)) return c.json({ error: "owner query parameter must be a Solana address" }, 400);
    return c.json(flights.byOwner(owner));
  });

  app.get("/flights/:id", async (c) => {
    const id = c.req.param("id");
    if (!isPk(id)) return c.json({ error: "bad pending address" }, 400);
    let f = flights.get(id);
    if (!f) { await deps.upsertFromChain(id).catch(() => null); f = flights.get(id); }
    return f ? c.json(f) : c.json({ error: "not found" }, 404);
  });

  app.get("/flights/:id/radio", (c) => c.json(radio.list(c.req.param("id"))));

  app.get("/flights/:id/radio/stream", (c) => {
    const id = c.req.param("id");
    // resume after the last line a reconnecting EventSource has seen
    let last = Number(c.req.header("last-event-id") ?? 0) || 0;
    return streamSSE(c, async (stream) => {
      let wake: (() => void) | null = null;
      const unsub = radio.subscribe(id, () => wake?.());
      let open = true;
      stream.onAbort(() => { open = false; wake?.(); });
      const until = Date.now() + 4 * 60_000; // the client reconnects (and resumes) after this
      try {
        while (open && Date.now() < until) {
          for (const r of radio.listAfter(id, last)) { last = r.id; await stream.writeSSE({ id: String(r.id), data: JSON.stringify(r.line) }); }
          await new Promise<void>((r) => { wake = r; setTimeout(r, 2_000); });
          wake = null;
        }
      } finally { unsub(); }
    });
  });

  app.get("/evidence/:file", (c) => {
    const hash = c.req.param("file").replace(/\.json$/, "").toLowerCase();
    if (!/^[0-9a-f]{64}$/.test(hash)) return c.json({ error: "bad hash" }, 400);
    const json = evidenceStore.get(hash);
    if (!json) return c.json({ error: "not found" }, 404);
    return c.body(json, 200, { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=31536000, immutable" });
  });

  app.post("/flights/:id/recheck", async (c) => {
    const id = c.req.param("id");
    const row = flights.raw(id);
    if (!row) return c.json({ ok: false, error: "not found" }, 404);
    if (row.status !== "in_air") return c.json({ ok: false, error: "flight is not in the air" }, 409);
    if (deps.isBusy(id)) return c.json({ ok: true, queued: false, note: "already being evaluated" });
    const since = now() - (row.last_eval_ts ?? 0);
    if (row.last_eval_ts && since < RECHECK_MIN_SECS) return c.json({ ok: false, error: `wait ${RECHECK_MIN_SECS - since} s before the next re-check` }, 429);
    radio.push({ pending: id, ts: now(), kind: "thought", text: "Re-check requested." });
    return c.json({ ok: deps.enqueue(id, "recheck"), queued: true });
  });

  app.post("/flights/:id/label", async (c) => {
    const id = c.req.param("id");
    const b = await body(c);
    const f = flights.get(id);
    if (!f) return c.json({ ok: false, error: "not found" }, 404);
    if (b.owner !== f.owner) return c.json({ ok: false, error: "owner does not match this flight" }, 403);
    const label = typeof b.label === "string" ? cleanLabel(b.label) : "";
    const contact = b.contact == null || b.contact === "" ? "" : b.contact;
    if (contact !== "" && !isPk(contact)) return c.json({ ok: false, error: "contact must be a Solana address" }, 400);
    if (contact === f.recipient) return c.json({ ok: false, error: "the known address must differ from the recipient" }, 400);
    // the owner's address is public: only their signature shows that the request is theirs
    const ts = Number(b.ts);
    try {
      verifyOwnerOnce(`details:${id}`, { owner: f.owner, ts, signature: b.signature, message: transferDetailsMessage({ owner: f.owner, pending: id, label, contact, ts }) });
    } catch (e) { return c.json({ ok: false, error: (e as Error).message }, 403); }
    const before = flights.raw(id)?.contact ?? null;
    flights.setLabel(id, label || null, contact || null);
    // the investigation starts right after the send, usually before this arrives: look again with the contact
    if (contact && contact !== before && f.status === "in_air") flights.planEval(id, now());
    return c.json({ ok: true });
  });

  app.post("/flights/announce", async (c) => {
    const b = await body(c);
    if (!isPk(b.pending)) return c.json({ ok: false, error: "bad pending address" }, 400);
    const sig = typeof b.sig === "string" ? b.sig.slice(0, 100) : undefined;
    for (let i = 0; i < 6; i++) {
      const r = await deps.upsertFromChain(b.pending, sig);
      if (r.foreign) return c.json({ ok: false, error: "this Airlock account uses another agent" }, 409);
      if (r.found) return c.json({ ok: true, isNew: r.isNew });
      await sleep(700);
    }
    return c.json({ ok: false, error: "pending account not found on chain (yet)" }, 404);
  });

  // protected addresses: the owner signs for each one, the address itself is always derived, never accepted
  const laneDto = ({ address, recipient, kind, label, createdAt }: LaneRow) => ({ address, recipient, kind, label, createdAt });
  app.get("/lanes", (c) => {
    const owner = c.req.query("owner");
    if (!isPk(owner)) return c.json({ error: "owner query parameter must be a Solana address" }, 400);
    return c.json(lanes.byOwner(owner).map(laneDto));
  });
  app.post("/lanes", async (c) => {
    const b = await body(c);
    if (!isPk(b.owner) || !isPk(b.recipient)) return c.json({ ok: false, error: "owner and recipient must be Solana addresses" }, 400);
    const { owner, recipient } = b, kind = b.kind === 1 ? 1 : 0, label = typeof b.label === "string" ? cleanLabel(b.label) : "", ts = Number(b.ts);
    try { verifyOwnerOnce(`lane:${owner}`, { owner, ts, signature: b.signature, message: laneMessage({ owner, recipient, kind, label, ts }) }); } catch (e) { return c.json({ ok: false, error: (e as Error).message }, 403); }
    try { return c.json({ ok: true, lane: laneDto(await addLane({ owner, recipient, kind, label: label || null })) }); } catch (e) { return c.json({ ok: false, error: (e as Error).message }, 409); }
  });

  app.get("/radar", (c) => c.json(radarSummary()));

  // Anyone may ask about any address (it is public data), but every new question spends our data quota.
  const HOUR = 3_600_000;
  const checksPerIp = new RateLimiter({ max: Number(process.env.CHECKS_PER_IP_HOUR || 30), windowMs: HOUR });
  const checksOverall = new RateLimiter({ max: Number(process.env.CHECKS_TOTAL_HOUR || 200), windowMs: HOUR });
  app.get("/check", async (c) => {
    const recipient = c.req.query("recipient"), contact = c.req.query("contact") || null, kind = c.req.query("kind") === "1" ? 1 : 0;
    if (!isPk(recipient) || (contact !== null && (!isPk(contact) || contact === recipient))) return c.json({ error: "recipient and contact must be different Solana addresses" }, 400);
    if (!deps.check) return c.json({ error: "not available" }, 503);
    const ask: CheckRequest = { recipient, kind, contact: kind === 0 ? contact : null };
    if (!isChecked(ask)) {
      let peer: string | undefined;
      try { peer = c.req.header("cf-connecting-ip") ?? deps.peer?.(c); } catch { /* unknown peer (tests) */ }
      const ip = clientIp(peer, c.req.header("x-forwarded-for"));
      if (!checksPerIp.take(ip)) return c.json({ error: "too many checks, try again later" }, 429);
      if (!checksOverall.take("all")) { checksPerIp.refund(ip); return c.json({ error: "too many checks, try again later" }, 429); }
    }
    return c.json(await deps.check(ask));
  });

  app.get("/tokens", async (c) => {
    const mints = [...new Set((c.req.query("mints") ?? "").split(",").map((s) => s.trim()).filter(Boolean))];
    if (!mints.length || mints.length > 30 || !mints.every(isPk)) return c.json({ error: "mints must be 1–30 comma-separated Solana addresses" }, 400);
    return c.json(deps.tokens ? await deps.tokens(mints) : []);
  });

  // per-wallet agent model / own OpenRouter key; changes are signed by the wallet (verified in llm.ts)
  app.get("/agent-settings", (c) => {
    const owner = c.req.query("owner") ?? "";
    try { new PublicKey(owner); } catch { return c.json({ error: "bad owner" }, 400); }
    return c.json(publicSettings(owner));
  });
  app.post("/agent-settings", async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as SaveBody;
    try { return c.json(saveSettings(b)); } catch (e) { return c.text((e as Error).message, 400); }
  });

  app.post("/telegram/link", async (c) => {
    const b = await body(c);
    if (!isPk(b.owner)) return c.json({ error: "owner must be a Solana address" }, 400);
    // a claimed code moves the wallet's notifications to a new chat, so only its owner may ask for one
    const ts = Number(b.ts);
    try {
      verifyOwnerOnce(`telegram:${b.owner}`, { owner: b.owner, ts, signature: b.signature, message: telegramLinkMessage({ owner: b.owner, ts }) });
    } catch (e) { return c.json({ error: (e as Error).message }, 403); }
    const code = randomBytes(6).toString("base64url").replace(/[-_]/g, "x").slice(0, 8);
    telegram.createCode(b.owner, code);
    return c.json({ code, url: TELEGRAM_BOT_USERNAME ? `https://t.me/${TELEGRAM_BOT_USERNAME.replace(/^@/, "")}?start=${code}` : null });
  });

  // ------------------------------------------------ internal: Telegram bot only (x-internal-secret)
  app.use("/internal/*", async (c, next) => {
    if (!checkSecret(c.req.header("x-internal-secret"))) return c.json({ ok: false, error: "forbidden" }, 403);
    await next();
  });
  const lang = (v: unknown) => (v === "en" ? "en" : "pl") as "pl" | "en";

  app.post("/internal/telegram/claim", async (c) => {
    const b = await body(c);
    const chatId = String(b.chatId ?? "");
    if (typeof b.code !== "string" || !/^[A-Za-z0-9]{4,32}$/.test(b.code) || !isChatId(chatId)) return c.json({ ok: false, error: "bad request" }, 400);
    const r = telegram.claim(b.code, chatId, lang(b.lang));
    return c.json(r, r.ok ? 200 : r.error === "unknown" ? 404 : 410);
  });

  app.get("/internal/telegram/chats", (c) => {
    const owner = c.req.query("owner");
    if (!isPk(owner)) return c.json({ error: "owner must be a Solana address" }, 400);
    return c.json(telegram.chatsFor(owner));
  });

  app.get("/internal/telegram/chat/:chatId", (c) => {
    const chatId = c.req.param("chatId");
    if (!isChatId(chatId)) return c.json({ error: "bad chat id" }, 400);
    return c.json(telegram.chat(chatId));
  });

  app.post("/internal/telegram/lang", async (c) => {
    const b = await body(c);
    const chatId = String(b.chatId ?? "");
    if (!isChatId(chatId) || (b.lang !== "pl" && b.lang !== "en")) return c.json({ ok: false, error: "bad request" }, 400);
    telegram.setLang(chatId, b.lang);
    return c.json({ ok: true });
  });

  app.post("/internal/telegram/unlink", async (c) => {
    const b = await body(c);
    const chatId = String(b.chatId ?? "");
    if (!isChatId(chatId)) return c.json({ ok: false, error: "bad request" }, 400);
    return c.json({ ok: true, removed: telegram.unlink(chatId) });
  });

  if (IS_TEST) {
    // the faucet spends the crank's SOL: limit per address, per client IP and overall (per hour, in memory)
    const stored = (name: string) => !deps.persistLimits ? undefined : ({
      get: (k: string): number[] => { try { return JSON.parse(kv.get(`rl:${name}:${k}`) ?? "[]"); } catch { return []; } },
      set: (k: string, v: number[]) => { kv.set(`rl:${name}:${k}`, JSON.stringify(v)); },
    });
    const perAddr = new RateLimiter({ max: Number(process.env.FAUCET_PER_ADDRESS_HOUR ?? 2), windowMs: HOUR }, Date.now, stored("addr"));
    const perIp = new RateLimiter({ max: Number(process.env.FAUCET_PER_IP_HOUR ?? 6), windowMs: HOUR }, Date.now, stored("ip"));
    const overall = new RateLimiter({ max: Number(process.env.FAUCET_TOTAL_HOUR ?? 20), windowMs: HOUR }, Date.now, stored("all"));
    app.post("/dev/faucet", async (c) => {
      const b = await body(c);
      if (!isPk(b.owner)) return c.json({ ok: false, error: "owner must be a Solana address" }, 400);
      let peer: string | undefined;
      try { peer = c.req.header("cf-connecting-ip") ?? deps.peer?.(c); } catch { /* unknown peer (tests) */ }
      const ip = clientIp(peer, c.req.header("x-forwarded-for"));
      const addr = String(b.owner);
      if (!perAddr.take(addr)) return c.json({ ok: false, error: "faucet limit for this address, try again later" }, 429);
      if (!perIp.take(ip)) { perAddr.refund(addr); return c.json({ ok: false, error: "faucet limit for this network, try again later" }, 429); }
      if (!overall.take("all")) { perAddr.refund(addr); perIp.refund(ip); return c.json({ ok: false, error: "the test faucet is busy, try again later" }, 429); }
      try {
        return c.json(await deps.faucet(new PublicKey(b.owner)));
      } catch (e) {
        perAddr.refund(addr); perIp.refund(ip); overall.refund("all");
        console.error(`[faucet] ${b.owner}: ${String((e as Error).message ?? e).slice(0, 300)}`); // e.g. the crank ran out of SOL
        return c.json({ ok: false, error: String((e as Error).message ?? e).slice(0, 200) }, 500);
      }
    });
  }

  return app;
}
