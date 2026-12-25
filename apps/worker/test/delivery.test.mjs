// What the worker says about money must be true: delivery, reconciliation, second evaluation and alarm, run
// against a fake cluster that can be broken on demand (fakeWorld.mjs).
import { test, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { createWorld, muleRows, pk } from "./fakeWorld.mjs";

const agent = Keypair.generate(), crank = Keypair.generate();
Object.assign(process.env, {
  WORKER_DB_PATH: ":memory:", EVIDENCE_DIR: "", SOLANA_CLUSTER: "devnet", AGENT_LLM: "0", INTERNAL_SECRET: "test-secret", HEARTBEAT_URL: "",
  RPC_URL: "http://chain.test", RPC_WS_URL: "", DATA_RPC_URL: "http://data.test", PROGRAM_ID: "",
  COINGECKO_API_KEY: "test-key", COINGECKO_BASE_URL: "http://cg.test/api/v3", CG_HISTORY_START: "2024-06-01",
  AGENT_KEYPAIR_JSON: JSON.stringify([...agent.secretKey]), CRANK_KEYPAIR_JSON: JSON.stringify([...crank.secretKey]),
});

const T0 = 1_797_000_000;
const world = createWorld(agent.publicKey.toBase58());
let C, L, A, API, DB, H, N, R, shared;
const told = [];
before(async () => {
  R = await import("../dist/runtime.js"); R.installFetch();
  DB = await import("../dist/db.js"); N = await import("../dist/notify.js"); H = await import("../dist/health.js");
  A = await import("../dist/agent.js"); L = await import("../dist/listener.js"); C = await import("../dist/crank.js"); API = await import("../dist/api.js");
  shared = await import("@airlock/shared");
  N.setNotifySink(async (b) => { told.push(b); });
  mock.timers.enable({ apis: ["Date"], now: T0 * 1000 });
});

const setNow = (t) => mock.timers.setTime(t * 1000);
let investigate; // full pipeline only in the tests that need it
beforeEach(() => {
  setNow(T0);
  for (const t of ["flights", "radio", "kv", "tg_links", "tg_codes", "evidence", "lanes"]) DB.db.exec(`DELETE FROM ${t}`);
  world.vaults.clear(); world.pendings.clear(); world.history.clear(); world.txs.clear(); world.refuse.clear(); world.cgRows.clear(); world.lamports.clear(); world.tokens.clear(); world.raw.clear();
  world.broken = () => false; world.cgStatus = 200;
  for (const a of [world.requests, world.sent, world.pings, world.cgCalls, told]) a.length = 0;
  investigate = [];
  A.scheduler.enqueue = (p, m) => { investigate.push([p, m]); return true; };
  A.scheduler.isBusy = () => false;
});

const watch = (owner) => DB.db.prepare("INSERT INTO tg_links (owner, chat_id, linked_at) VALUES (?,?,?)").run(owner, "1", 0);
const status = (p) => DB.flights.get(p.id)?.status;
const news = (type) => told.filter((b) => b.type === type).length;
/** What one Cloudflare tick does with its 44 requests. */
const tick = () => R.runCounted(44, async () => { await L.reconcile(C.RELEASE_COST).catch(() => {}); return C.crankOnce(); });

test("an RPC error at delivery time ends in a delivery, not in a false 'delivered'", async () => {
  const v = world.vault(), p = world.transfer(v);
  watch(v.owner);
  await L.reconcile();
  setNow(p.releaseTs + 5);
  for (const dead of [() => true, (m) => m === "getAccountInfo", (m) => m === "sendTransaction", (m) => m === "getLatestBlockhash"]) {
    world.broken = dead;
    const r = await C.crankOnce();
    await L.reconcile().catch(() => {});
    assert.equal(status(p), "in_air");
    assert.ok(r.problem, "the failure is reported to /health");
  }
  assert.equal(news("landed"), 0);
  world.broken = () => false;
  assert.deepEqual((await C.crankOnce()).released, [p.id]);
  assert.equal(status(p), "landed");
  assert.equal(world.pendings.size, 0, "the money really left the escrow");
  await C.crankOnce(); await L.reconcile();
  assert.equal(news("landed"), 1, "told once");
});

test("a closed account is reported only as the chain says: cancelled, returned or delivered", async () => {
  for (const [by, want] of [[0, "cancelled"], [1, "cancelled"], [2, "returned"], ["release", "landed"]]) {
    const v = world.vault(), p = world.transfer(v);
    watch(v.owner);
    await L.reconcile();
    const sig = world.close(p, by);
    setNow(p.releaseTs + 5); // time alone used to decide "landed"
    world.broken = (m) => m === "getSignaturesForAddress" || m === "getTransaction";
    await L.reconcile(); await C.crankOnce();
    assert.equal(status(p), "in_air", "no answer proves nothing");
    world.broken = () => false;
    await L.reconcile();
    assert.equal(status(p), want);
    assert.equal(DB.flights.get(p.id).lastTx, sig);
    assert.equal(news(want), want === "cancelled" ? (by === 0 ? 1 : 2) : 1);
    setNow(T0);
  }
});

test("a closed account without a known transaction stays open and is asked about less and less often", async () => {
  const p = world.transfer(world.vault());
  await L.reconcile();
  world.pendings.delete(p.id);
  let asked = 0;
  for (let m = 0; m < 60; m++) {
    setNow(T0 + m * 60); world.requests.length = 0;
    await L.reconcile();
    asked += world.requests.filter((x) => x === "getSignaturesForAddress").length;
  }
  assert.equal(status(p), "in_air");
  assert.ok(asked >= 4 && asked <= 8, `asked ${asked} times in an hour`);
  assert.equal(DB.radio.list(p.id).filter((l) => /is closed/.test(l.text)).length, 1);
});

test("a transfer already marked delivered by mistake is put back and then really delivered", async () => {
  const v = world.vault(), p = world.transfer(v);
  watch(v.owner);
  await L.reconcile();
  setNow(p.releaseTs + 5);
  DB.flights.setStatus(p.id, "landed"); N.notifyStatus(p.id, "landed"); // what the old crank did
  await L.reconcile();
  assert.equal(status(p), "landed", "a node may lag right after a real delivery: wait");
  setNow(p.releaseTs + 200);
  world.broken = (m) => m === "getAccountInfo";
  await L.reconcile();
  assert.equal(status(p), "landed", "not changed without a second look");
  world.broken = () => false;
  await L.reconcile();
  assert.equal(status(p), "in_air");
  await C.crankOnce();
  assert.equal(status(p), "landed");
  assert.equal(world.pendings.size, 0);
  assert.equal(news("landed"), 2, "the real delivery is announced");
});

test("only vaults that name our agent are served; a removed agent does not stop deliveries", async () => {
  const foreign = world.vault(pk()), revoked = world.vault("11111111111111111111111111111111"), ours = world.vault();
  const a = world.transfer(foreign), b = world.transfer(revoked), c = world.transfer(ours);
  await L.reconcile();
  assert.equal(DB.flights.get(a.id), null);
  assert.deepEqual(investigate.map(([p]) => p).sort(), [b.id, c.id].sort());
  assert.deepEqual(await L.upsertFromChain(a.id), { found: true, isNew: false, foreign: true });
  world.requests.length = 0;
  await L.reconcile();
  assert.deepEqual(world.requests, ["getProgramAccounts"], "a foreign vault costs nothing after the first look");

  const app = API.createApp({ enqueue: () => true, isBusy: () => false, upsertFromChain: L.upsertFromChain, faucet: async () => ({ ok: true }), status: () => ({}) });
  const res = await app.request("/flights/announce", { method: "POST", body: JSON.stringify({ pending: a.id }), headers: { "content-type": "application/json" } });
  assert.equal(res.status, 409);

  // one that an older worker had already stored
  DB.flights.upsert({ pending: a.id, vault: a.vault, owner: a.owner, recipient: a.recipient, mint: a.mint, symbol: "SOL", decimals: 9, amount: 1, nonce: 0, createdTs: a.createdTs, floorTs: a.floorTs, maxTs: a.maxTs, releaseTs: a.releaseTs, isSelf: false, kind: 0, status: "in_air" });
  assert.equal(C.recheckAll(), 2);
  setNow(T0 + 1300);
  assert.deepEqual((await C.crankOnce()).released.sort(), [b.id, c.id].sort());
  assert.ok(world.pendings.has(a.id));
});

test("deliveries that keep failing do not stop new transfers or healthy deliveries", async () => {
  const v = world.vault();
  const stuck = Array.from({ length: 30 }, () => world.transfer(v, { releaseTs: T0 + 100 }));
  for (const p of stuck) world.refuse.add(p.id);
  await L.reconcile();
  setNow(T0 + 200);
  const good = world.transfer(v, { releaseTs: T0 + 210 });
  await tick();
  assert.equal(status(good), "in_air", "noticed in the first tick");
  let delivered = 0;
  for (let m = 1; m <= 15 && !delivered; m++) { setNow(T0 + 200 + m * 60); await tick(); if (status(good) === "landed") delivered = m; }
  assert.ok(delivered > 0, "delivered");
  assert.ok(delivered <= 5, `delivered after ${delivered} ticks`);
  for (const p of stuck) assert.equal(status(p), "in_air");
  // and they are still retried: the block is lifted, the money arrives
  world.refuse.clear();
  for (let m = 16; m <= 60; m++) { setNow(T0 + 200 + m * 60); await tick(); }
  assert.equal(world.pendings.size, 0);
  assert.ok(DB.radio.list(stuck[0].id).filter((l) => /Release failed/.test(l.text)).length === 1, "the reason is logged once");
});

test("a refused delivery is retried less and less often, but at least every 15 minutes", async () => {
  const p = world.transfer(world.vault(), { releaseTs: T0 });
  world.refuse.add(p.id);
  await L.reconcile();
  const at = [];
  for (let m = 0; m <= 90; m++) {
    setNow(T0 + m * 60); world.requests.length = 0;
    await C.crankOnce();
    if (world.requests.includes("sendTransaction")) at.push(m);
  }
  assert.deepEqual(at, [0, 1, 3, 7, 15, 30, 45, 60, 75, 90]);
});

test("a suspicious recipient gets the second evaluation 10 minutes later and the money comes back", async () => {
  A.scheduler.enqueue = undefined; A.scheduler.isBusy = undefined; // the real pipeline
  const v = world.vault(), p = world.transfer(v);
  watch(v.owner);
  muleRows(world, p.recipient, T0);
  await L.reconcile(); await A.idle();
  assert.equal(DB.flights.get(p.id).decision, "refund_pending");
  assert.equal(C.recheckPlanned(T0 + 600), 0, "not before ten minutes have passed");
  setNow(T0 + 610);
  assert.equal(C.recheckPlanned(), 1);
  assert.equal(C.recheckPlanned(), 0, "planned once");
  await A.idle();
  assert.equal(DB.flights.get(p.id).decision, "refund");
  assert.equal(status(p), "returned");
  assert.deepEqual(world.sent.filter((s) => s.kind === "refund"), [{ kind: "refund", pending: p.id, to: shared.ata(new PublicKey(v.id), new PublicKey(p.mint)).toBase58(), rentTo: v.owner }]);
});

test("no second evaluation is planned when it could not finish before the delivery", async () => {
  A.scheduler.enqueue = undefined; A.scheduler.isBusy = undefined;
  const p = world.transfer(world.vault(), { maxTs: T0 + 600, releaseTs: T0 + 600 });
  muleRows(world, p.recipient, T0);
  await L.reconcile(); await A.idle();
  assert.equal(DB.flights.get(p.id).decision, "refund_pending");
  assert.equal(DB.flights.raw(p.id).next_eval_ts, null);
});

test("missing CoinGecko data is called missing data, not a new address", async () => {
  A.scheduler.enqueue = undefined; A.scheduler.isBusy = undefined;
  const v = world.vault(), quiet = world.transfer(v);
  watch(v.owner);
  await L.reconcile(); await A.idle();
  assert.equal(told.at(-1).hypothesis, "H4_fresh_quiet", "complete data without transfers: really a new address");
  assert.equal(told.at(-1).dataComplete, true);
  world.cgStatus = 401; // e.g. an expired key
  const p = world.transfer(v);
  await L.reconcile(); await A.idle();
  assert.equal(told.at(-1).pending, p.id);
  assert.equal(told.at(-1).hypothesis, "unknown");
  assert.equal(told.at(-1).dataComplete, false);
  assert.notEqual(quiet.id, p.id);
  assert.equal(H.health().ok, true, "one bad check is not an outage");
  for (let i = 0; i < 2; i++) { world.transfer(v); await L.reconcile(); await A.idle(); }
  assert.match(H.health().problems.join(), /CoinGecko/);
});

test("a known address added after sending is checked, signed by the owner", async () => {
  A.scheduler.enqueue = undefined; A.scheduler.isBusy = undefined;
  const kp = Keypair.generate(), owner = kp.publicKey.toBase58(), known = pk();
  const v = world.vault(); world.vaults.get(v.id).owner = v.owner = owner;
  const p = world.transfer(v);
  await L.reconcile(); await A.idle();
  assert.ok(!world.cgCalls.some((c) => c.endsWith(known)));
  const app = API.createApp({ enqueue: A.enqueue, isBusy: A.isBusy, upsertFromChain: L.upsertFromChain, faucet: async () => ({ ok: true }), status: () => ({}) });
  const d = { owner, pending: p.id, label: "Brat", contact: known, ts: T0 };
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(shared.transferDetailsMessage(d)), kp.secretKey)).toString("base64");
  const res = await app.request(`/flights/${p.id}/label`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...d, signature }) });
  assert.equal(res.status, 200);
  assert.equal(C.recheckPlanned(), 1);
  await A.idle();
  assert.ok(world.cgCalls.some((c) => c.endsWith(known)), "the contact's history was read");
});

test("the external monitor is pinged only while the worker works, and /health says what is wrong", async () => {
  const url = "http://monitor.test/abc";
  const app = API.createApp({ enqueue: () => true, isBusy: () => false, upsertFromChain: L.upsertFromChain, faucet: async () => ({ ok: true }), status: () => ({}) });
  H.mark("chain", null); H.mark("crank", null);
  assert.equal(await H.heartbeat(url), true);
  assert.equal((await app.request("/health")).status, 200);
  setNow(T0 + 240); H.mark("chain", "fetch failed"); H.mark("crank", null);
  assert.equal(await H.heartbeat(url), true, "a short hiccup is no alarm");
  setNow(T0 + 420); H.mark("chain", "fetch failed"); H.mark("crank", null);
  assert.equal(await H.heartbeat(url), false);
  assert.equal(world.pings.length, 2);
  const res = await app.request("/health"), body = await res.json();
  assert.equal(res.status, 503);
  assert.equal(body.ok, false);
  assert.match(body.problems[0], /reading transfers from Solana: no success for 7 min \(fetch failed\)/);
  H.mark("chain", "Failed to parse URL from https://rpc.example/?api-key=SECRET123: wss://rpc.example/SECRET123");
  assert.doesNotMatch(await (await app.request("/health")).text(), /SECRET123|rpc\.example/, "the RPC key stays private");
  H.mark("chain", null);
  assert.equal(await H.heartbeat(url), true, "recovers");
  assert.equal(await H.heartbeat(""), false, "optional");
});

test("a new wallet gets SOL for fees even where test USDC cannot be minted", async () => {
  const F = await import("../dist/faucet.js"), { USDC_MINT } = await import("../dist/env.js");
  const mint = (authority) => { const d = Buffer.alloc(82); d.writeUInt32LE(1, 0); authority.toBuffer().copy(d, 4); return d; };
  const poor = Keypair.generate().publicKey, rich = Keypair.generate().publicKey;
  world.lamports.set(rich.toBase58(), 400_000_000);
  world.raw.set(USDC_MINT.toBase58(), mint(Keypair.generate().publicKey)); // somebody else's mint
  const got = await F.faucet(poor);
  assert.equal(got.ok, true); assert.equal(got.sol, true); assert.equal(got.usdc, false);
  assert.deepEqual(world.sent, [{ kind: "sol", to: poor.toBase58(), lamports: 30_000_000 }]);
  await assert.rejects(F.faucet(rich), /mint authority/, "nothing to give: say so");
  world.sent.length = 0;
  world.raw.set(USDC_MINT.toBase58(), mint(crank.publicKey));
  const next = Keypair.generate().publicKey;
  assert.equal((await F.faucet(next)).usdc, true);
  assert.deepEqual(world.sent.map((x) => x.kind), ["sol", "mint"]);
});
