// Pure / offline tests for the worker: normalisation, budget enforcement, degradation ⇒ never refund,
// decision → on-chain action mapping, and the HTTP API contract against an in-memory SQLite db.
// run: pnpm --filter @airlock/worker test   (compiles to dist/ first)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { Keypair } from "@solana/web3.js";
import nacl from "tweetnacl";

process.env.WORKER_DB_PATH = ":memory:";
process.env.TELEGRAM_BOT_USERNAME = "";
process.env.COINGECKO_API_KEY = "";
process.env.AGENT_LLM = "0";
process.env.SOLANA_CLUSTER = "localnet";
process.env.BOT_INTERNAL_URL = "http://127.0.0.1:9"; // nothing listens there
process.env.INTERNAL_SECRET = "test-secret";

let S, I, A, API, DB, shared;
before(async () => {
  S = await import("../dist/sources.js");
  I = await import("../dist/investigator.js");
  A = await import("../dist/agent.js");
  API = await import("../dist/api.js");
  DB = await import("../dist/db.js");
  shared = await import("@airlock/shared");
});

const pk = () => Keypair.generate().publicKey.toBase58();
/** base64 wallet signature over a text */
const sign = (kp, text) => Buffer.from(nacl.sign.detached(new TextEncoder().encode(text), kp.secretKey)).toString("base64");
const wall = () => Math.floor(Date.now() / 1000);
const linkBody = (kp, ts = wall()) => { const owner = kp.publicKey.toBase58(); return { owner, ts, signature: sign(kp, shared.telegramLinkMessage({ owner, ts })) }; };
const NOW = 1_800_000_000;
const iso = (ts) => new Date(ts * 1000).toISOString();

// ------------------------------------------------------------------ normalisation

test("parseTs handles ISO, seconds and milliseconds", () => {
  assert.equal(S.parseTs("2026-12-13T00:00:00Z"), 1797120000);
  assert.equal(S.parseTs(1797120000), 1797120000);
  assert.equal(S.parseTs(1797120000123), 1797120000);
  assert.equal(S.parseTs("1797120000"), 1797120000);
});

test("normalise: owner mapping from cache, amount_raw fallback, dedupe, stable USD", async () => {
  const R = pk(), payer = pk(), payerAta = pk(), hub = pk();
  DB.ownerCache.put(payerAta, payer, true);
  DB.ownerCache.put(R, R, true);
  DB.ownerCache.put(hub, hub, true);
  const row = { tx_hash: "t1", direction: "in", token_address: "USDCmint", amount_raw: "2500000", amount: null, block_timestamp: iso(NOW), from_address: payerAta, to_address: R, symbol: "USDC", decimals: 6 };
  const out = { tx_hash: "t2", direction: "out", token_address: "USDCmint", amount_raw: "2400000", amount: "2.4", block_timestamp: String(NOW + 60), from_address: R, to_address: hub, symbol: "usdc", decimals: 6 };
  const ctx = S.newCtx();
  const n = await S.normalise(ctx, R, [row, row, out]);
  assert.equal(n.transfers.length, 2, "duplicate row dropped");
  const [i, o] = n.transfers;
  assert.equal(i.amount, 2.5);
  assert.equal(i.usd, 2.5);
  assert.equal(i.fromOwner, payer, "token account mapped to its owner");
  assert.equal(i.toOwner, R);
  assert.equal(i.mapped, true);
  assert.equal(o.toOwner, hub);
  assert.equal(o.ts, NOW + 60);
  assert.equal(n.ownerMap[payerAta], payer);
  assert.equal(ctx.calls.length, 0, "everything came from the owner cache");
});

// ------------------------------------------------------------------ budget

test("CoinGecko budget is enforced (no key ⇒ status 0 and gate D input false)", async () => {
  const ctx = S.newCtx(3);
  for (let i = 0; i < 3; i++) {
    const r = await S.cg(ctx, "recent", "/x", { a: i });
    assert.equal(r.status, 0);
  }
  await assert.rejects(() => S.cg(ctx, "recent", "/x"), S.BudgetExceeded);
  assert.equal(ctx.budgetExceeded, true);
  assert.equal(ctx.allCgOk, false);
  assert.equal(ctx.calls.length, 3);
  assert.ok(ctx.calls.every((c) => !c.url.includes("key")), "no key in logged URLs");
});

// ------------------------------------------------------------------ fake sources

/** Fake CoinGecko/RPC world. `world.rows[addr]` = raw CG transfer rows; every CG call goes through the real budget gate. */
function fakeSources(world) {
  const charge = (ctx, tool, status = world.status ?? 200) => {
    S.checkCgBudget(ctx);
    S.logCall(ctx, { url: `/fake/${tool}`, params: {}, ts: NOW, status, ms: 1, sha256Body: "x", source: "coingecko", tool });
    return status === 200;
  };
  return {
    async transfers(ctx, tool, addr, params) {
      if (!charge(ctx, tool)) return null;
      let rows = world.rows[addr] ?? [];
      if (params.direction) rows = rows.filter((r) => r.direction === params.direction);
      const from = params.from ?? NOW - 7 * 86400, to = params.to ?? NOW + 1;
      rows = rows.filter((r) => { const t = S.parseTs(r.block_timestamp); return t >= from && t <= to; });
      return params.per_page === 1 ? rows.slice(0, 1) : rows;
    },
    async balances(ctx, addr) { if (!charge(ctx, "balances")) return null; return { totalValueUsd: world.balances[addr] ?? 0, updatedAt: NOW - 60 }; },
    async trades(ctx) { if (!charge(ctx, "trades")) return null; return []; },
    normalise: S.normalise,
    async rpcAge() { return { floorDays: world.rpcAgeDays, exhausted: false }; },
    async freshCanary() { return { missing: world.canaryMissing ? ["sig"] : [] }; },
  };
}

/** Recipient that receives from 6 fresh payers in 24 h and sweeps each within 3 min to an aggregating hub. */
function muleWorld() {
  const R = pk(), H = pk();
  const rows = { [R]: [], [H]: [] };
  for (let i = 0; i < 6; i++) {
    const p = pk(), t = NOW - 3600 * (i + 1);
    for (const a of [p, R, H]) DB.ownerCache.put(a, a, true);
    rows[R].push({ tx_hash: `in${i}`, direction: "in", token_address: "U", amount_raw: "10000000", amount: "10", block_timestamp: iso(t), from_address: p, to_address: R, symbol: "USDC", decimals: 6 });
    rows[R].push({ tx_hash: `out${i}`, direction: "out", token_address: "U", amount_raw: "10000000", amount: "10", block_timestamp: iso(t + 180), from_address: R, to_address: H, symbol: "USDC", decimals: 6 });
  }
  for (let i = 0; i < 30; i++) rows[H].push({ tx_hash: `h${i}`, direction: "in", token_address: "U", amount_raw: "20000000", amount: "20", block_timestamp: iso(NOW - 3000 * i), from_address: pk(), to_address: H, symbol: "USDC", decimals: 6 });
  return { R, H, world: { rows, balances: { [R]: 1, [H]: 5 }, rpcAgeDays: 0.5, canaryMissing: false } };
}

const subject = (R, extra = {}) => ({ pending: pk(), recipient: R, isSelf: false, kind: 0, createdTs: NOW - 60, floorTs: NOW + 600, maxTs: NOW + 86400, releaseTs: NOW + 86400, contact: null, previousR1PassTs: null, ...extra });

test("investigator runs the mandatory minimum and stays within the CoinGecko budget", async () => {
  const { R, H, world } = muleWorld();
  const inv = await I.investigate(subject(R), { mode: "full", llm: false, sources: fakeSources(world), now: NOW });
  const cgCalls = inv.calls.filter((c) => c.source === "coingecko").length;
  assert.ok(cgCalls <= shared.T.investigationMaxCgCalls, `${cgCalls} CG calls`);
  for (const t of ["recent", "inflow24", "outflow24", "balances", "age_probe", "rpc_age", "fresh_canary", "hub"]) assert.ok(inv.toolsRun.some((k) => k.startsWith(`${t}:`)), `ran ${t}`);
  assert.equal(inv.obs.hubs[0].address, H);
  assert.equal(inv.obs.completeness.allCallsOk, true);
});

test("full data + second evaluation ≥10 min later reaches refund; kind=business never does", async () => {
  const { R, world } = muleWorld();
  const first = await I.investigate(subject(R), { mode: "full", llm: false, sources: fakeSources(world), now: NOW });
  const g1 = shared.evaluate(first.obs);
  assert.equal(g1.decision, "refund_pending", JSON.stringify(g1.r1.conditions.filter((c) => !c.pass)));
  const second = await I.investigate(subject(R, { previousR1PassTs: NOW - 700 }), { mode: "full", llm: false, sources: fakeSources(world), now: NOW });
  assert.equal(shared.evaluate(second.obs).decision, "refund");
  const biz = await I.investigate(subject(R, { kind: 1, previousR1PassTs: NOW - 700 }), { mode: "full", llm: false, sources: fakeSources(world), now: NOW });
  assert.notEqual(shared.evaluate(biz.obs).decision, "refund");
});

test("degradation: no CoinGecko data ⇒ hold to max, never refund", async () => {
  const { R, world } = muleWorld();
  const inv = await I.investigate(subject(R, { previousR1PassTs: NOW - 700 }), { mode: "full", llm: false, sources: fakeSources({ ...world, status: 0 }), now: NOW });
  const g = shared.evaluate(inv.obs);
  assert.equal(g.d.pass, false);
  assert.equal(g.decision, "max");
});

test("degradation: CoinGecko behind RPC (canary) or budget exhausted ⇒ never refund", async () => {
  const { R, world } = muleWorld();
  const lag = await I.investigate(subject(R, { previousR1PassTs: NOW - 700 }), { mode: "full", llm: false, sources: fakeSources({ ...world, canaryMissing: true }), now: NOW });
  assert.notEqual(shared.evaluate(lag.obs).decision, "refund");
  const { R: R2, world: w2 } = muleWorld();
  const inv = await I.investigate(subject(R2, { previousR1PassTs: NOW - 700 }), { mode: "recheck", cache: null, llm: false, sources: fakeSources(w2), now: NOW });
  // budget squeeze: re-run with a 2-call budget by recheck mode and a cache that forces the small budget
  const cache = { ...inv.cache, hubs: [] };
  const squeezed = await I.investigate(subject(R2, { previousR1PassTs: NOW - 700 }), { mode: "recheck", cache, llm: false, sources: fakeSources(w2), now: NOW });
  const g = shared.evaluate(squeezed.obs);
  assert.ok(squeezed.calls.filter((c) => c.source === "coingecko").length <= shared.T.recheckMaxCgCalls);
  if (squeezed.obs.completeness.budgetExceeded) assert.notEqual(g.decision, "refund");
});

test("shortened flight + incomplete data ⇒ extend_max to max_ts", async () => {
  const { R, world } = muleWorld();
  const inv = await I.investigate(subject(R, { releaseTs: NOW + 600 }), { mode: "full", llm: false, sources: fakeSources({ ...world, status: 429 }), now: NOW });
  const g = shared.evaluate(inv.obs);
  assert.equal(g.decision, "extend_max");
  assert.equal(g.targetTs, NOW + 86400);
});

// ------------------------------------------------------------------ decision → chain action

const F = { isSelf: false, kind: 0, releaseTs: NOW + 86400, floorTs: NOW + 600, maxTs: NOW + 86400 };
const G = (decision, dPass = true, targetTs = null) => ({ decision, targetTs, d: { pass: dPass, conditions: [] } });

test("planAction: hard safety rules", () => {
  assert.deepEqual(A.planAction(F, G("refund"), NOW, true), { kind: "refund" });
  assert.equal(A.planAction({ ...F, kind: 1 }, G("refund"), NOW, true).kind, "none");
  assert.equal(A.planAction({ ...F, isSelf: true }, G("refund"), NOW, true).kind, "none");
  assert.equal(A.planAction(F, G("refund", false), NOW, true).kind, "none");
  assert.equal(A.planAction(F, G("refund"), NOW + 86400, true).kind, "none", "window closed");
});

test("planAction: shorten never below floor, extend only when shortened, memo when holding", () => {
  assert.deepEqual(A.planAction(F, G("shorten_floor", true, NOW + 10), NOW, true), { kind: "shorten", newTs: NOW + 600 });
  assert.equal(A.planAction({ ...F, isSelf: true }, G("shorten_floor", true, NOW + 600), NOW, true).kind, "none");
  assert.deepEqual(A.planAction({ ...F, releaseTs: NOW + 600 }, G("extend_max", false, NOW + 86400), NOW, true), { kind: "extend", newTs: NOW + 86400 });
  assert.equal(A.planAction(F, G("max", false), NOW, true).kind, "memo");
  assert.equal(A.planAction(F, G("max", false), NOW, false).kind, "none");
  assert.equal(A.planAction(F, G("refund_pending"), NOW, true).kind, "memo");
});

test("evidence hash is stable and covers the decision", () => {
  const { R, world } = muleWorld();
  return I.investigate(subject(R), { mode: "full", llm: false, sources: fakeSources(world), now: NOW }).then((inv) => {
    const g = shared.evaluate(inv.obs);
    const card = shared.buildCard(g, inv.calls, null);
    const ev = A.buildEvidence("P", g, inv.calls, inv.ownerMap, card, NOW, "none");
    const h1 = shared.evidenceHash(ev).hex, h2 = shared.evidenceHash(JSON.parse(JSON.stringify(ev))).hex;
    assert.equal(h1, h2);
    assert.notEqual(h1, shared.evidenceHash({ ...ev, decision: "max" }).hex);
    assert.equal(ev.rule, "R1");
  });
});

// ------------------------------------------------------------------ API contract

test("API contract (in-memory db)", async () => {
  const enq = [];
  const app = API.createApp({
    enqueue: (p, m) => { enq.push([p, m]); return true; }, isBusy: () => false,
    upsertFromChain: async () => ({ found: false, isNew: false }), faucet: async () => ({ ok: true, sig: "s" }), status: () => ({ test: true }),
    tokens: async (mints) => mints.map((mint) => ({ mint, symbol: "SOL", name: "Solana", decimals: 9, priceUsd: 150 })),
  });
  const kp = Keypair.generate(), owner = kp.publicKey.toBase58(), pending = pk(), recipient = pk();
  DB.flights.upsert({ pending, vault: pk(), owner, recipient, mint: pk(), symbol: "SOL", decimals: 9, amount: 0.25, nonce: 0, createdTs: NOW, floorTs: NOW + 60, maxTs: NOW + 600, releaseTs: NOW + 600, isSelf: false, kind: 0, status: "in_air" });
  const j = async (r) => ({ status: r.status, body: await r.json() });

  const health = await j(await app.request("/health"));
  assert.equal(health.status, 200);
  assert.equal(health.body.ok, true);

  assert.equal((await app.request("/flights?owner=nope")).status, 400);
  const list = await j(await app.request(`/flights?owner=${owner}`));
  assert.equal(list.body.length, 1);
  const f = list.body[0];
  assert.equal(f.symbol, "SOL");
  assert.equal(f.decimals, 9);
  assert.equal(f.amount, 0.25);
  for (const k of ["pending", "vault", "owner", "recipient", "mint", "symbol", "decimals", "amount", "nonce", "createdTs", "floorTs", "maxTs", "releaseTs", "isSelf", "kind", "status", "decision", "evidenceHash", "card", "label", "lastTx", "updatedAt"]) assert.ok(k in f, `FlightDto.${k}`);
  assert.equal((await j(await app.request(`/flights/${pending}`))).body.pending, pending);
  assert.equal((await app.request(`/flights/${pk()}`)).status, 404);

  assert.equal((await app.request("/tokens?mints=nope")).status, 400);
  const quotes = await j(await app.request(`/tokens?mints=${pk()},${pk()}`));
  assert.equal(quotes.body.length, 2);
  assert.equal(quotes.body[0].priceUsd, 150);

  DB.radio.push({ pending, ts: NOW, kind: "call", text: "CoinGecko /transfers 24h in → 0 rows" });
  const radio = await j(await app.request(`/flights/${pending}/radio`));
  assert.equal(radio.body[0].kind, "call");

  const post = (path, body) => app.request(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  // details about a transfer: only with the owner's own fresh signature over exactly these details
  const details = (o = {}, by = kp) => { const d = { owner, pending, label: "Brat", contact: "", ts: wall(), ...o }; return { ...d, signature: sign(by, shared.transferDetailsMessage(d)) }; };
  const save = async (b) => (await post(`/flights/${pending}/label`, b)).status;
  const known = pk();
  assert.equal(await save({ label: "Mama", owner }), 403, "the public address alone proves nothing");
  assert.equal(await save(details({}, Keypair.generate())), 403, "signed by somebody else");
  assert.equal(await save({ ...details(), label: "Mama" }), 403, "changed after signing");
  assert.equal(await save({ ...details(), contact: known }), 403, "contact added after signing");
  assert.equal(await save(details({ pending: pk() })), 403, "signed for another transfer");
  assert.equal(await save(details({ ts: wall() - 301 })), 403, "too old");
  assert.equal(await save(details({ owner: pk() })), 403);
  assert.equal(await save(details({ contact: "bad" })), 400);
  assert.equal(await save(details({ contact: recipient })), 400, "the recipient is no known contact of itself");
  assert.equal(DB.flights.get(pending).label, null, "nothing was stored so far");
  const good = details({ label: "  Brat\n z   Krakowa ", contact: known });
  assert.equal(await save(good), 403, "the signed text holds the cleaned name");
  const cleaned = details({ label: shared.cleanLabel("  Brat\n z   Krakowa "), contact: known });
  assert.equal(await save(cleaned), 200);
  assert.equal(await save(cleaned), 403, "a signature works once");
  assert.equal(DB.flights.get(pending).label, "Brat z Krakowa");
  assert.equal(DB.flights.raw(pending).contact, known);
  assert.ok(DB.flights.plannedBy(wall()).some((f) => f.pending === pending), "looked at again with the contact");

  const rc = await j(await post(`/flights/${pending}/recheck`, {}));
  assert.equal(rc.body.ok, true);
  assert.deepEqual(enq[0], [pending, "recheck"]);
  assert.equal((await post(`/flights/${pk()}/recheck`, {})).status, 404);

  const hash = "ab".repeat(32);
  assert.equal((await app.request(`/evidence/${hash}.json`)).status, 404);
  DB.evidenceStore.put(hash, pending, '{"a":1}');
  const ev = await app.request(`/evidence/${hash}.json`);
  assert.equal(ev.status, 200);
  assert.deepEqual(await ev.json(), { a: 1 });

  const radar = await j(await app.request("/radar"));
  for (const k of ["generatedAt", "total", "early", "half", "full", "wouldReturn", "reviewedHonest", "rows"]) assert.ok(k in radar.body, `RadarSummary.${k}`);

  assert.equal((await post("/telegram/link", { owner })).status, 403, "knowing the address is not enough");
  assert.equal((await post("/telegram/link", { ...linkBody(Keypair.generate()), owner })).status, 403, "signed by somebody else");
  assert.equal((await post("/telegram/link", linkBody(kp, wall() - 301))).status, 403, "too old");
  const request = linkBody(kp);
  const tg = await j(await post("/telegram/link", request));
  assert.equal((await post("/telegram/link", request)).status, 403, "a signature works once");
  assert.ok(tg.body.code.length >= 6);
  assert.equal(tg.body.url, null);

  assert.equal((await post("/flights/announce", { pending: "x" })).status, 400);
  assert.deepEqual((await j(await post("/dev/faucet", { owner }))).body, { ok: true, sig: "s" });
  const cors = await app.request("/health", { headers: { origin: "http://localhost:3000" } });
  assert.ok(cors.headers.get("access-control-allow-origin"));
});

test("faucet is rate limited per address, per IP and overall", async () => {
  const { RateLimiter, clientIp } = await import("../dist/ratelimit.js");
  let t = 0;
  const rl = new RateLimiter({ max: 2, windowMs: 1000 }, () => t);
  assert.ok(rl.take("a")); assert.ok(rl.take("a")); assert.equal(rl.take("a"), false);
  assert.ok(rl.take("b"));
  t = 1500;
  assert.ok(rl.take("a"), "window slides");
  rl.refund("a"); assert.ok(rl.take("a"));
  assert.equal(clientIp("127.0.0.1", "9.9.9.9, 1.2.3.4"), "1.2.3.4");
  assert.equal(clientIp("8.8.8.8", "1.2.3.4"), "8.8.8.8", "XFF is ignored unless the peer is the local proxy");

  let calls = 0;
  const app = API.createApp({ enqueue: () => true, isBusy: () => false, upsertFromChain: async () => ({ found: false, isNew: false }), faucet: async () => { calls++; return { ok: true }; }, status: () => ({}) });
  const f = (owner) => app.request("/dev/faucet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner }) });
  const o1 = pk();
  assert.equal((await f(o1)).status, 200);
  assert.equal((await f(o1)).status, 200);
  assert.equal((await f(o1)).status, 429, "third call for the same address in an hour");
  assert.equal(calls, 2);
  for (let i = 0; i < 10; i++) await f(pk());
  assert.ok(calls <= 6, "per-IP cap held (calls=" + calls + ")");
});

test("budget exhausted mid-investigation ⇒ data incomplete ⇒ never refund", async () => {
  const { R, world } = muleWorld();
  const ctx = S.newCtx(3, 40, 60_000);
  const tb = new I.Toolbox(ctx, subject(R, { previousR1PassTs: NOW - 700 }), fakeSources(world), () => {}, NOW);
  await I.minimumPlan(tb, "full", null);
  const obs = I.buildObs(tb, tb.subj, NOW, null);
  assert.equal(obs.completeness.budgetExceeded, true);
  assert.equal(ctx.calls.filter((c) => c.source === "coingecko").length, 3);
  const g = shared.evaluate(obs);
  assert.equal(g.d.pass, false);
  assert.notEqual(g.decision, "refund");
});

// ------------------------------------------------------------------ Telegram linking (bot <-> worker internal API)

test("checkSecret: constant-time match, empty never matches", () => {
  assert.equal(API.checkSecret("test-secret"), true);
  assert.equal(API.checkSecret("test-secreT"), false);
  assert.equal(API.checkSecret(""), false);
  assert.equal(API.checkSecret(undefined), false);
  assert.equal(API.checkSecret("x", ""), false);
});

test("telegram code claim: single use, 15 min expiry, unknown code", () => {
  const owner = pk(), t = 1_900_000_000;
  DB.telegram.createCode(owner, "codeA001", t);
  assert.deepEqual(DB.telegram.claim("nope0000", "111", "pl", t), { ok: false, error: "unknown" });
  assert.deepEqual(DB.telegram.claim("codeA001", "111", "en", t + 60), { ok: true, owner });
  assert.deepEqual(DB.telegram.claim("codeA001", "222", "pl", t + 61), { ok: false, error: "used" }, "second claim refused");
  assert.deepEqual(DB.telegram.chatsFor(owner), [{ chatId: "111", lang: "en" }], "the first chat keeps the link");

  DB.telegram.createCode(owner, "codeB002", t);
  assert.deepEqual(DB.telegram.claim("codeB002", "333", "pl", t + 15 * 60 + 1), { ok: false, error: "expired" });
  assert.deepEqual(DB.telegram.claim("codeB002", "333", "pl", t + 15 * 60 + 2), { ok: false, error: "expired" }, "expired stays expired");

  // a new claim moves the owner to the new chat; the chat keeps its language setting
  DB.telegram.createCode(owner, "codeC003", t);
  DB.telegram.setLang("444", "en");
  assert.equal(DB.telegram.claim("codeC003", "444", "pl", t + 5).ok, true);
  assert.deepEqual(DB.telegram.chatsFor(owner), [{ chatId: "444", lang: "en" }]);
  assert.deepEqual(DB.telegram.chat("444"), { owners: [owner], lang: "en" });
  assert.equal(DB.telegram.unlink("444"), 1);
  assert.deepEqual(DB.telegram.chatsFor(owner), []);
});

test("internal telegram endpoints require the secret and follow the claim rules", async () => {
  const app = API.createApp({ enqueue: () => true, isBusy: () => false, upsertFromChain: async () => ({ found: false, isNew: false }), faucet: async () => ({ ok: true }), status: () => ({}) });
  const kp = Keypair.generate(), owner = kp.publicKey.toBase58();
  const req = (path, body, secret = "test-secret") => app.request(path, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", ...(secret ? { "x-internal-secret": secret } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const { code } = await (await req("/telegram/link", linkBody(kp), null)).json();

  assert.equal((await req("/internal/telegram/claim", { code, chatId: "42", lang: "pl" }, null)).status, 403, "no secret");
  assert.equal((await req("/internal/telegram/claim", { code, chatId: "42", lang: "pl" }, "wrong")).status, 403, "wrong secret");
  assert.equal((await req(`/internal/telegram/chats?owner=${owner}`, null, null)).status, 403);
  assert.equal((await req("/internal/telegram/claim", { code, chatId: "not-a-chat" })).status, 400);
  assert.equal((await req("/internal/telegram/claim", { code: "zzzzzzzz", chatId: "42" })).status, 404);

  const ok = await req("/internal/telegram/claim", { code, chatId: "42", lang: "en" });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, owner });
  const again = await req("/internal/telegram/claim", { code, chatId: "43", lang: "en" });
  assert.equal(again.status, 410);
  assert.deepEqual(await again.json(), { ok: false, error: "used" });

  assert.deepEqual(await (await req(`/internal/telegram/chats?owner=${owner}`)).json(), [{ chatId: "42", lang: "en" }]);
  assert.equal((await req("/internal/telegram/lang", { chatId: "42", lang: "pl" })).status, 200);
  assert.deepEqual(await (await req("/internal/telegram/chat/42")).json(), { owners: [owner], lang: "pl" });
  assert.deepEqual(await (await req("/internal/telegram/unlink", { chatId: "42" })).json(), { ok: true, removed: 1 });
  assert.deepEqual(await (await req("/internal/telegram/chat/42")).json(), { owners: [], lang: "pl" });
});

test("optional calls that run past the budget after the minimum plan do not make the data incomplete", async () => {
  const { R, world } = muleWorld();
  const ctx = S.newCtx(20, 40, 60_000);
  const tb = new I.Toolbox(ctx, subject(R), fakeSources(world), () => {}, NOW);
  await I.minimumPlan(tb, "full", null);
  assert.equal(I.buildObs(tb, tb.subj, NOW, null).completeness.budgetExceeded, false);
  for (let k = 0; k < 30 && !ctx.budgetExceeded; k++) await tb.run("history", { k: k % 4 + 1 + Math.floor(k / 4) * 10 });
  assert.equal(ctx.budgetExceeded, true); // the explorer did hit the cap
  assert.equal(I.buildObs(tb, tb.subj, NOW, null).completeness.budgetExceeded, false);
});

test("flights stored before multi-token support read back as USDC", () => {
  const pending = pk();
  DB.db.prepare("INSERT INTO flights (pending, owner, recipient, mint, amount, status) VALUES (?,?,?,?,?,?)").run(pending, pk(), pk(), pk(), 5, "in_air");
  DB.db.prepare("UPDATE flights SET symbol = NULL, decimals = NULL WHERE pending = ?").run(pending);
  const f = DB.flights.get(pending);
  assert.equal(f.symbol, "USDC");
  assert.equal(f.decimals, 6);
});

test("checking an address before a send: same rules, nothing stored, a repeated question costs nothing", async () => {
  const { checkRecipient, isChecked } = await import("../dist/check.js");
  const { R, world } = muleWorld();
  const src = fakeSources(world);
  let asked = 0;
  const counted = { ...src, balances: (...a) => { asked++; return src.balances(...a); } };
  const ask = { recipient: R, kind: 0, contact: null };
  const before = DB.db.prepare("SELECT (SELECT COUNT(*) FROM flights) + (SELECT COUNT(*) FROM radio) + (SELECT COUNT(*) FROM evidence) AS n").get().n;
  const [a, b] = await Promise.all([checkRecipient(ask, counted, NOW), checkRecipient(ask, counted, NOW)]);
  assert.equal(a.decision, "refund_pending", "one look is never enough for an automatic return");
  assert.equal(a, b);
  assert.equal(a.complete, true);
  const once = asked;
  await checkRecipient(ask, counted, NOW);
  assert.equal(asked, once, "answered from memory");
  assert.ok(isChecked(ask));
  assert.equal(isChecked({ ...ask, kind: 1 }), false, "a business is another question");
  assert.equal(DB.db.prepare("SELECT (SELECT COUNT(*) FROM flights) + (SELECT COUNT(*) FROM radio) + (SELECT COUNT(*) FROM evidence) AS n").get().n, before);

  const w2 = muleWorld(), ask2 = { recipient: w2.R, kind: 0, contact: null };
  assert.equal((await checkRecipient(ask2, fakeSources({ ...w2.world, status: 0 }), NOW)).complete, false);
  assert.equal(isChecked(ask2), false, "incomplete data is asked for again next time");
});

test("GET /check: validates, ignores a contact for a business, limits new questions per client", async () => {
  const seen = [];
  const base = { enqueue: () => true, isBusy: () => false, upsertFromChain: async () => ({ found: false, isNew: false }), faucet: async () => ({ ok: true }), status: () => ({}) };
  const app = API.createApp({ ...base, check: async (o) => { seen.push(o); return { decision: "max", card: {} }; } });
  const R = pk(), K = pk();
  assert.equal((await app.request("/check?recipient=nope")).status, 400);
  assert.equal((await app.request(`/check?recipient=${R}&contact=${R}`)).status, 400);
  assert.equal((await app.request(`/check?recipient=${R}&contact=${K}`)).status, 200);
  assert.equal((await app.request(`/check?recipient=${R}&kind=1&contact=${K}`)).status, 200);
  assert.deepEqual(seen, [{ recipient: R, kind: 0, contact: K }, { recipient: R, kind: 1, contact: null }]);
  let last;
  for (let i = 0; i < 30; i++) last = await app.request(`/check?recipient=${pk()}`);
  assert.equal(last.status, 429);
  assert.equal(seen.length, 30);
  assert.equal((await API.createApp(base).request(`/check?recipient=${R}`)).status, 503);
});

test("a source with the whole history: the mandatory questions come first, and nothing the model does can spoil them", async () => {
  const R = pk(), rows = [];
  const friends = [pk(), pk(), pk()];
  for (let d = 2; d < 420; d += 10) {
    const f = friends[(d / 2) % 3 | 0];
    rows.push([`p${d}`, d, f, R, 40], [`s${d}`, d - 1, R, pk(), 15]);
    if (d % 40 === 2) rows.push([`b${d}`, d - 1.5, R, f, 10]);
    if (d % 30 === 2) { const pool = pk(); rows.push([`x${d}`, d - 0.3, R, pool, 12], [`x${d}`, d - 0.3, pool, R, 12]); }
  }
  const lifeRows = rows.map(([tx, d, from, to, usd]) => ({ tx, ts: Math.round(NOW - d * 86400), kind: "transfer", from, to, mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", amount: usd, usd }));
  const raw = lifeRows.map((r) => ({ tx_hash: r.tx, direction: r.to === R ? "in" : "out", token_address: "U", amount_raw: String(r.amount * 1e6), amount: String(r.amount), block_timestamp: iso(r.ts), from_address: r.from, to_address: r.to, symbol: "USDC", decimals: 6 }));
  for (const r of lifeRows) for (const a of [r.from, r.to]) DB.ownerCache.put(a, a, true);
  const world = { rows: { [R]: raw }, balances: { [R]: 900 }, rpcAgeDays: 400, canaryMissing: false };
  const src = fakeSources(world), order = [];
  const sources = {
    ...src,
    async life(ctx, tool, addr) { S.checkCgBudget(ctx); S.logCall(ctx, { url: "/fake/life", params: {}, ts: NOW, status: 200, ms: 1, sha256Body: "x", source: "coingecko", tool }); order.push(tool); const mine = addr === R; return { rows: mine ? lifeRows : [], transfers: mine ? raw : [], whole: true, since: 0 }; },
    async transfers(ctx, tool, ...a) { order.push(tool); if (tool.startsWith("history")) { S.logCall(ctx, { url: "/fake/history", params: {}, ts: NOW, status: 500, ms: 1, sha256Body: "x", source: "coingecko", tool }); return null; } return src.transfers(ctx, tool, ...a); },
  };
  const plain = shared.evaluate((await I.investigate(subject(R), { mode: "full", llm: false, sources, now: NOW })).obs);
  assert.equal(plain.decision, "shorten_floor", JSON.stringify([plain.warning, plain.s.conditions.filter((c) => !c.pass), plain.d.conditions.filter((c) => !c.pass)]));

  const realFetch = globalThis.fetch;
  let turn = 0;
  const asked = [];
  globalThis.fetch = async (_url, o) => {
    asked.push(JSON.parse(o.body));
    const calls = turn++ === 0 ? ["history", "history", "life"].map((name, i) => ({ id: `c${i}`, type: "function", function: { name, arguments: JSON.stringify(name === "history" ? { k: i } : {}) } })) : undefined;
    return new Response(JSON.stringify({ choices: [{ finish_reason: calls ? "tool_calls" : "stop", message: { role: "assistant", content: calls ? null : "ordinary", tool_calls: calls } }] }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    order.length = 0;
    const inv = await I.investigate(subject(R), { mode: "full", llm: true, llmCfg: { apiKey: "k", model: "m", source: "server" }, sources, now: NOW });
    assert.equal(inv.llmUsed, true);
    assert.equal(order[0], "life", "the code reads the history before the model is asked");
    assert.equal(order.filter((t) => t === "life").length, 1, "a question already answered is not paid for twice");
    assert.match(asked[0].messages[1].content, /Already read by the code/);
    assert.deepEqual(shared.evaluate(inv.obs).decision, plain.decision, "the model's failed extra call does not make the data incomplete");
  } finally { globalThis.fetch = realFetch; }
});
