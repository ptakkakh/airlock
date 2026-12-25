// The worker on Cloudflare: shared core logic + Durable Object storage + alarm-driven agent runs.
// @ts-nocheck — Cloudflare runtime types are not installed.
import { webhookCallback } from "grammy";
import { COINGECKO_ATTRIBUTION } from "@airlock/shared";
import { createBot } from "../../../bot/src/bot.js";
import { handleNotify } from "../../../bot/src/notify.js";
import { createApp } from "../api.js";
import { checkRecipient } from "../check.js";
import { enqueue, isBusy, runDecision, scheduler } from "../agent.js";
import { moveMoney, recheckAll, recheckPlanned, RELEASE_COST } from "../crank.js";
import { flights, journalStore, kv, now, radio, runs, setDriver, telegram, db } from "../db.js";
import { AGENT, CRANK, COINGECKO_API_KEY, DATA_LABEL, DATA_SOURCE, HEARTBEAT_URL, INTERNAL_SECRET, TELEGRAM_BOT_USERNAME, WEB_APP_URL } from "../env.js";
import { faucet } from "../faucet.js";
import { heartbeat, mark } from "../health.js";
import { serverLlm } from "../llm.js";
import { flushNotifications, setNotifySink } from "../notify.js";
import { reconcile, upsertFromChain } from "../listener.js";
import { checkSecret } from "../api.js";
import { runCounted, runJournaled } from "../runtime.js";
import { limits } from "../sources.js";
import { tokenQuotes } from "../tokens.js";

/** Workers Free allows 50 outgoing requests per invocation; stay below it. */
const LIMIT = Number(process.env.SUBREQUEST_LIMIT || 44);
const MAX_PASSES = 16;
const MAX_RUN_AGE_SECS = 20 * 60;

let ctx: any;
let app: ReturnType<typeof createApp>;
let telegramHook: ((r: Request) => Promise<Response>) | null = null;
let bot: any = null;

/** The SQL storage of the Durable Object behind the same interface as node:sqlite. */
function makeDriver(sql: any) {
  return {
    exec(s: string) { for (const part of s.split(/;\s*\n/)) { const t = part.trim(); if (t) sql.exec(t).toArray(); } },
    prepare(q: string) {
      return {
        run: (...a: any[]) => { sql.exec(q, ...a).toArray(); return { changes: Number(sql.exec("SELECT changes() AS c").one().c) }; },
        get: (...a: any[]) => sql.exec(q, ...a).toArray()[0],
        all: (...a: any[]) => sql.exec(q, ...a).toArray(),
      };
    },
  };
}

const armAlarm = (ms = 50) => { void Promise.resolve(ctx.storage.setAlarm(Date.now() + ms)).catch((e) => console.warn("[alarm]", e?.message ?? e)); };

export function init(doCtx: any) {
  ctx = doCtx;
  setDriver(makeDriver(ctx.storage.sql));
  limits.noDeadline = true; // a run spans several invocations; the request budget is what limits it
  scheduler.enqueue = (pending, mode) => { const ok = runs.add(pending, mode); if (ok) armAlarm(); return ok; };
  scheduler.isBusy = (pending) => runs.has(pending);

  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  if (token) {
    const w = {
      claim: async (code: string, chatId: string, lang: string) => { const r = telegram.claim(code, chatId, lang as any); return r.ok ? { ok: true, owner: r.owner } : { ok: false, error: r.error }; },
      chats: async (owner: string) => telegram.chatsFor(owner),
      chat: async (chatId: string) => telegram.chat(chatId),
      setLang: async (chatId: string, lang: string) => telegram.setLang(chatId, lang as any),
      unlink: async (chatId: string) => telegram.unlink(chatId),
      flights: async (owner: string) => flights.byOwner(owner),
    };
    bot = createBot(token, w as any, WEB_APP_URL.replace(/\/+$/, ""));
    telegramHook = webhookCallback(bot, "cloudflare-mod", { secretToken: process.env.TELEGRAM_WEBHOOK_SECRET || undefined });
    setNotifySink(async (body) => {
      await handleNotify(body as any, {
        secret: "", webAppUrl: WEB_APP_URL.replace(/\/+$/, ""), lookupChats: async (o: string) => telegram.chatsFor(o), status: () => ({}),
        send: async (chatId: string, m: any) => {
          try {
            await bot.api.sendMessage(chatId, m.text, { parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: m.reply_markup });
            return true;
          } catch (e) { console.warn(`[bot] send failed: ${String((e as Error).message).slice(0, 120)}`); return false; }
        },
      });
    });
  }

  const flags = { coingecko: DATA_SOURCE === "coingecko" && !!COINGECKO_API_KEY, dataSource: DATA_SOURCE, llm: serverLlm(), agentKey: !!AGENT, crankKey: !!CRANK, sampler: false, telegram: !!TELEGRAM_BOT_USERNAME, runtime: "cloudflare" };
  app = createApp({ enqueue, isBusy, upsertFromChain, faucet, tokens: tokenQuotes, check: (o) => checkRecipient(o), status: () => ({ ...flags }), persistLimits: true });
  console.log(`[tower] up · crank ${CRANK ? CRANK.publicKey.toBase58() : "none"} · agent ${AGENT ? AGENT.publicKey.toBase58() : "none"} · recipient history: ${DATA_SOURCE === "coingecko" ? COINGECKO_ATTRIBUTION : DATA_LABEL}`);
}

// ------------------------------------------------------------------ HTTP

const IMPORTABLE = new Set(["flights", "radio", "evidence", "owners", "tg_links", "tg_codes", "tg_chats", "agent_settings", "kv", "lanes"]);

/** One-off data move from the old Node worker's SQLite (x-internal-secret). */
async function importRows(req: Request): Promise<Response> {
  if (!checkSecret(req.headers.get("x-internal-secret"), INTERNAL_SECRET)) return Response.json({ ok: false, error: "forbidden" }, { status: 403 });
  const b = (await req.json()) as { table: string; rows: Record<string, unknown>[] };
  if (!IMPORTABLE.has(b.table)) return Response.json({ ok: false, error: "table not importable" }, { status: 400 });
  let n = 0;
  for (const row of b.rows) {
    const cols = Object.keys(row);
    if (!cols.every((c) => /^[a-z_0-9]+$/.test(c))) return Response.json({ ok: false, error: "bad column" }, { status: 400 });
    db.prepare(`INSERT OR REPLACE INTO ${b.table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`).run(...cols.map((c) => row[c] ?? null));
    n++;
  }
  return Response.json({ ok: true, imported: n });
}

export async function handle(req: Request): Promise<Response> {
  const path = new URL(req.url).pathname;
  return runCounted(LIMIT, async () => {
    if (path === "/telegram/webhook" && req.method === "POST") {
      if (!telegramHook) return new Response("telegram is not configured", { status: 503 });
      try {
        if (bot && !bot.isInited()) await bot.init();
        const r = await telegramHook(req);
        await flushNotifications();
        return r;
      } catch (e) { console.error("[telegram]", (e as Error).message); return new Response("error", { status: 500 }); }
    }
    if (path === "/internal/import" && req.method === "POST") return importRows(req);
    const res = await app.fetch(req);
    await flushNotifications();
    return res;
  });
}

// ------------------------------------------------------------------ cron: crank, reconciliation, hourly re-checks

let ticking = false;
export async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await runCounted(LIMIT, async () => {
      // new transfers first: deliveries that keep failing must not use up the requests needed to notice them
      try { await reconcile(RELEASE_COST); mark("chain", null); } catch (e) { mark("chain", (e as Error).message); console.warn("[reconcile]", (e as Error).message); }
      try { mark("crank", await moveMoney()); } catch (e) { mark("crank", (e as Error).message); console.warn("[crank]", (e as Error).message); }
      recheckPlanned();
      const d = new Date();
      const hourKey = d.toISOString().slice(0, 13);
      if (d.getUTCMinutes() >= 7 && kv.get("hourly") !== hourKey) {
        kv.set("hourly", hourKey);
        const n = recheckAll();
        if (n) console.log(`[crank] hourly re-evaluation queued for ${n} flight(s)`);
      }
      await flushNotifications();
    });
    await runCounted(1, () => heartbeat(HEARTBEAT_URL));
    // watchdog: runs waiting but no alarm armed (e.g. after a restart)
    if (runs.count() > 0 && (await ctx.storage.getAlarm()) == null) armAlarm(100);
  } finally { ticking = false; }
}

// ------------------------------------------------------------------ alarm: one pass of the oldest agent run

let stepping = false;
export async function alarm(): Promise<void> {
  if (stepping) return;
  stepping = true;
  try {
    const run = runs.next();
    if (!run) return;
    if (run.attempts >= MAX_PASSES || now() - run.createdAt > MAX_RUN_AGE_SECS) {
      radio.push({ pending: run.pending, ts: now(), kind: "error", text: "Investigation did not finish in time — the payment stays held to the maximum window." });
      runs.finish(run);
    } else {
      runs.bump(run.pending);
      try {
        const r = await runJournaled(
          { run: `${run.pending}:${run.t0}`, t0: run.t0, store: journalStore, limit: LIMIT },
          () => runDecision(run.pending, run.mode, { radioSeen: run.radioN, onRadio: (n) => runs.setRadio(run.pending, n) }),
        );
        if (r.done) { await flushNotifications(); runs.finish(run); }
      } catch (e) {
        radio.push({ pending: run.pending, ts: now(), kind: "error", text: `Investigation failed: ${String((e as Error)?.message ?? e).slice(0, 200)}` });
        runs.finish(run);
      }
    }
  } finally { stepping = false; }
  if (runs.count() > 0) armAlarm(100);
}
