// Protected addresses, end to end on the fake cluster: a plain payment from any wallet becomes a held, checked and
// delivered (or returned) send without the sender opening the app. History comes from Helius here, not CoinGecko.
import { test, before, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
import nacl from "tweetnacl";
import { createWorld, muleRows, pk, PROGRAM, SOL } from "./fakeWorld.mjs";

const agent = Keypair.generate(), crank = Keypair.generate();
Object.assign(process.env, {
  WORKER_DB_PATH: ":memory:", EVIDENCE_DIR: "", SOLANA_CLUSTER: "devnet", AGENT_LLM: "0", INTERNAL_SECRET: "test-secret", HEARTBEAT_URL: "",
  RPC_URL: "http://chain.test", RPC_WS_URL: "", DATA_RPC_URL: "http://data.test", PROGRAM_ID: "", COINGECKO_API_KEY: "", DATA_SOURCE: "",
  AGENT_KEYPAIR_JSON: JSON.stringify([...agent.secretKey]), CRANK_KEYPAIR_JSON: JSON.stringify([...crank.secretKey]),
});

const T0 = 1_797_000_000, USDC = "HMr2Rb7H2xjjXdTBFYKTFjmEk74fPqo98AQbZcqUC6QW";
const world = createWorld(agent.publicKey.toBase58());
let C, L, A, DB, N, R, S, H, shared, app;
const told = [], queue = [];
before(async () => {
  R = await import("../dist/runtime.js"); R.installFetch();
  DB = await import("../dist/db.js"); N = await import("../dist/notify.js"); H = await import("../dist/health.js");
  A = await import("../dist/agent.js"); L = await import("../dist/listener.js"); C = await import("../dist/crank.js"); S = await import("../dist/lanes.js");
  const API = await import("../dist/api.js");
  shared = await import("@airlock/shared");
  N.setNotifySink(async (b) => { told.push(b); });
  A.scheduler.enqueue = (p, m) => { queue.push([p, m]); return true; };
  app = API.createApp({ enqueue: () => true, isBusy: () => false, upsertFromChain: L.upsertFromChain, faucet: async () => ({ ok: true }), status: () => ({}) });
  mock.timers.enable({ apis: ["Date"], now: T0 * 1000 });
});
const setNow = (t) => mock.timers.setTime(t * 1000);
beforeEach(() => {
  setNow(T0);
  for (const t of ["flights", "radio", "kv", "tg_links", "lanes"]) DB.db.exec(`DELETE FROM ${t}`);
  for (const m of [world.vaults, world.pendings, world.history, world.txs, world.refuse, world.cgRows, world.lamports, world.tokens]) m.clear();
  world.broken = () => false; world.heliusDown = false; world.usd = new Map(); world.prices = { [SOL]: 60 };
  for (const a of [world.requests, world.sent, told, queue]) a.length = 0;
});

const laneOf = (vault, recipient, kind = 0) => shared.lanePda(new PublicKey(PROGRAM), new PublicKey(vault), new PublicKey(recipient), kind).toBase58();
const ataOf = (owner, mint) => shared.ata(new PublicKey(owner), new PublicKey(mint)).toBase58();
/** an owner whose wallet we can sign with, their vault, and one protected address */
async function setUp({ label = "Ania", recipient = pk(), kind = 0 } = {}) {
  const wallet = Keypair.generate(), owner = wallet.publicKey.toBase58(), v = world.vault(undefined, { owner, lanes: true });
  DB.db.prepare("INSERT INTO tg_links (owner, chat_id, linked_at) VALUES (?,?,?)").run(owner, "1", 0);
  const r = await ask(wallet, { recipient, label, kind });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return { wallet, owner, vault: v.id, recipient, lane: r.body.lane.address };
}
async function ask(wallet, { recipient, label = "", kind = 0, ts = Math.floor(Date.now() / 1000), sign = wallet, owner = wallet.publicKey.toBase58() }) {
  const signature = Buffer.from(nacl.sign.detached(new TextEncoder().encode(shared.laneMessage({ owner, recipient, kind, label, ts })), sign.secretKey)).toString("base64");
  const res = await app.request("/lanes", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ owner, recipient, kind, label, ts, signature }) });
  return { status: res.status, body: await res.json() };
}
const tick = () => R.runCounted(44, async () => { await L.reconcile(C.RELEASE_COST).catch(() => {}); const p = await C.moveMoney(); C.recheckPlanned(); return p; });
const news = () => told.map((b) => b.type);

test("pay the address from any wallet: noticed, held, delivered; the app was never opened", async () => {
  const o = await setUp();
  assert.equal(o.lane, laneOf(o.vault, o.recipient));
  await tick();
  assert.equal(world.sent.length, 0, "an empty address costs nothing");
  world.lamports.set(o.lane, 100_000_000);
  await tick(); await tick();
  assert.deepEqual(world.sent.map((s) => [s.kind, s.amount]), [["open", 100_000_000]]);
  const id = world.sent[0].pending, f = DB.flights.get(id);
  assert.deepEqual([f.status, f.amount, f.symbol, f.recipient, f.label, f.fromLane], ["in_air", 0.1, "SOL", o.recipient, "Ania", true]);
  assert.deepEqual(queue, [[id, "full"]]);
  assert.deepEqual(news(), ["started"], "told once");
  assert.equal(told[0].label, "Ania");
  setNow(f.releaseTs + 5);
  await tick(); await tick();
  assert.equal(DB.flights.get(id).status, "landed");
  assert.equal(world.sent.at(-1).rentTo, crank.publicKey.toBase58(), "the rent comes back to the one who lent it");
  assert.deepEqual(news(), ["started", "landed"]);
  world.lamports.set(o.lane, 200_000_000); // the same address works again
  await tick();
  assert.equal(DB.flights.byOwner(o.owner).length, 2);
});

test("a suspicious recipient: the agent returns the money to the sender's wallet after two checks", async () => {
  const o = await setUp();
  muleRows(world, o.recipient, T0);
  // dust and a worthless token must not hide the pattern
  world.cgRows.get(o.recipient).push(
    { tx_hash: "dust", direction: "in", mint: SOL, symbol: "SOL", decimals: 9, amount: "0.002", amount_raw: "2000000", block_timestamp: new Date((T0 - 100) * 1000).toISOString(), from_address: pk(), to_address: o.recipient },
    { tx_hash: "junk", direction: "in", mint: pk(), symbol: "", decimals: 0, amount: "9999", amount_raw: "9999", block_timestamp: new Date((T0 - 90) * 1000).toISOString(), from_address: pk(), to_address: o.recipient });
  world.lamports.set(o.lane, 100_000_000);
  await tick();
  const id = world.sent[0].pending;
  assert.equal((await A.runDecision(id, "full")).decision, "refund_pending");
  assert.equal(DB.flights.get(id).status, "in_air");
  setNow(T0 + 11 * 60);
  queue.length = 0; await tick();
  assert.deepEqual(queue, [[id, "recheck"]]);
  const second = await A.runDecision(id, "recheck");
  assert.equal(second.decision, "refund");
  assert.equal(DB.flights.get(id).status, "returned");
  const refund = world.sent.find((s) => s.kind === "refund");
  assert.deepEqual([refund.to, refund.rentTo], [o.owner, crank.publicKey.toBase58()]);
  assert.ok(second.obs.transfers.every((t) => !["dust", "junk"].includes(t.txHash)));
  const f = DB.flights.get(id);
  assert.equal(f.card.sources.coingeckoCalls, 0); assert.ok(f.card.sources.heliusCalls > 0);
  assert.ok(!JSON.stringify([f.card, DB.radio.list(id)]).includes("CoinGecko"), "nothing is credited to a source that was not asked");
});

test("Helius silent: the money waits the full time, nothing is returned, /health says so", async () => {
  const o = await setUp();
  muleRows(world, o.recipient, T0);
  world.lamports.set(o.lane, 100_000_000);
  await tick();
  const id = world.sent[0].pending;
  world.heliusDown = true;
  for (let i = 0; i < 3; i++) { const r = await A.runDecision(id, "full"); assert.equal(r.decision, "max"); assert.equal(r.obs.completeness.allCallsOk, false); }
  assert.match(H.health().problems.join(), /Helius: incomplete data/);
  assert.equal(DB.flights.get(id).status, "in_air");
});

test("the age of an address is its first transfer, in one call", async () => {
  const o = await setUp(), iso = (d) => new Date((T0 - d * 86400) * 1000).toISOString();
  const row = (d, i) => ({ tx_hash: `a${i}`, direction: "in", symbol: "USDC", decimals: 6, amount: "25", amount_raw: "25000000", block_timestamp: iso(d), from_address: pk(), to_address: o.recipient });
  world.cgRows.set(o.recipient, [row(700, 0), row(3, 1)]);
  world.lamports.set(o.lane, 100_000_000);
  await tick();
  const r = await A.runDecision(world.sent[0].pending, "full");
  assert.equal(Math.round(r.obs.cgAgeDays), 700);
});

test("tokens and wrapped SOL count too; amounts too small to be worth the fees wait on the address", async () => {
  const o = await setUp();
  world.lamports.set(o.lane, 4_000_000);
  world.tokens.set(ataOf(o.lane, USDC), 400_000);
  await tick();
  assert.equal(world.sent.length, 0);
  world.lamports.set(o.lane, 6_000_000); // topped up
  world.tokens.set(ataOf(o.lane, SOL), 1_000_000);
  world.tokens.set(ataOf(o.lane, USDC), 12_500_000);
  await tick();
  assert.deepEqual(DB.flights.byOwner(o.owner).map((f) => [f.symbol, f.amount]).sort(), [["SOL", 0.007], ["USDC", 12.5]]);
});

test("only the owner can have an address watched, and only for somebody else", async () => {
  const o = await setUp(), thief = Keypair.generate(), r = pk();
  setNow(T0 + 1);
  assert.equal((await ask(o.wallet, { recipient: r, sign: thief })).status, 403);
  assert.equal((await ask(o.wallet, { recipient: o.owner })).status, 409);
  setNow(T0 + 2);
  assert.equal((await ask(o.wallet, { recipient: o.vault })).status, 409);
  assert.equal((await ask(thief, { recipient: r })).status, 409, "no Airlock account");
  world.vault(pk(), { owner: thief.publicKey.toBase58(), lanes: true });
  setNow(T0 + 3);
  assert.match((await ask(thief, { recipient: r })).body.error, /another agent/);
  world.vault(undefined, { owner: thief.publicKey.toBase58() });
  setNow(T0 + 4);
  assert.match((await ask(thief, { recipient: r })).body.error, /no protected addresses/);
  assert.equal(DB.lanes.count(), 1);
  // the same recipient again only renames the address
  setNow(T0 + 5);
  assert.equal((await ask(o.wallet, { recipient: o.recipient, label: "Anna" })).body.lane.address, o.lane);
  const list = await (await app.request(`/lanes?owner=${o.owner}`)).json();
  assert.deepEqual(list.map((l) => [l.address, l.label]), [[o.lane, "Anna"]]);
});

test("trouble on the way: nothing is lost, nothing is sent twice, one bad address does not hold up the others", async () => {
  const a = await setUp({ label: "A" }), b = await setUp({ label: "B" });
  world.lamports.set(a.lane, 50_000_000); world.lamports.set(b.lane, 60_000_000);
  for (const dead of ["getMultipleAccounts", "getLatestBlockhash", "sendTransaction"]) {
    world.broken = (m) => m === dead;
    assert.ok(await tick(), `${dead}: reported`);
    assert.equal(world.sent.length, 0);
  }
  world.broken = () => false;
  world.refuse.add(a.lane);
  assert.equal(await tick(), null);
  assert.deepEqual(world.sent.map((s) => s.amount), [60_000_000]);
  world.refuse.clear();
  for (let i = 1; i < 6; i++) { setNow(T0 + i * 60); await tick(); }
  assert.deepEqual(world.sent.filter((s) => s.kind === "open").map((s) => s.amount), [60_000_000, 50_000_000]);
  // the node did not show the new account right away: reconciliation finds it, and the sender still hears about it
  world.lamports.set(b.lane, 70_000_000);
  let hide = true; const pendings = new Set(world.pendings.keys());
  world.broken = (m, p) => hide && m === "getAccountInfo" && world.pendings.has(p[0]) && !pendings.has(p[0]);
  told.length = 0; await tick(); hide = false; await tick(); await tick();
  assert.deepEqual(news(), ["started"]);
});

test("many addresses: every one is reached within a few ticks and a tick stays within its requests", async () => {
  const o = await setUp();
  const make = DB.db.prepare("INSERT INTO lanes (address, owner, vault, recipient, kind, label, created_at) VALUES (?,?,?,?,0,NULL,0)");
  let last;
  for (let i = 0; i < 400; i++) { const r = pk(); last = laneOf(o.vault, r); make.run(last, o.owner, o.vault, r); }
  world.lamports.set(last, 10_000_000);
  let n = 0;
  while (!world.sent.length && n < 10) { world.requests.length = 0; await tick(); n++; assert.ok(world.requests.length <= 44, `${world.requests.length} requests`); }
  assert.ok(n <= 5, `${n} ticks`);
});
