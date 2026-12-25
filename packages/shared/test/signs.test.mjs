import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCard, evaluate, isOrdinaryLife, lifeStats, looksLike, NATIVE_MINT, ORDINARY_POINTS, score, weigh } from "../dist/index.js";

const NOW = 1_797_000_000, DAY = 86400, A = "ADDRESSxxxxxxxxEND";
let n = 0;
const row = (daysAgo, from, to, usd, over = {}) => ({ tx: `tx${++n}`, ts: NOW - daysAgo * DAY, kind: "transfer", from, to, mint: NATIVE_MINT, amount: usd, usd, ...over });
const life = (rows, over = {}) => ({ ...lifeStats(A, rows, true), ...over });
const obs = (l, over = {}) => ({
  recipient: A, now: NOW, isSelf: false, kind: 0, createdTs: NOW - 60, floorTs: NOW + 600, maxTs: NOW + DAY, releaseTs: NOW + DAY,
  transfers: [], balanceUsd: 100, balancesUpdatedAt: NOW - 60, cgAgeDays: 300, rpcAgeFloorDays: 300, cgHistoryStart: NOW - 400 * DAY,
  hubs: [], contact: null, completeness: { allCallsOk: true, paginationComplete: true, budgetExceeded: false, canaryMissingInCg: false },
  previousR1PassTs: null, life: l, ...over,
});
const ids = (w) => w.signs.map((s) => s.id);

/** paid by the same three people for a year, pays them back and many shops */
function ordinary() {
  const rows = [];
  for (let d = 2; d < 360; d += 12) {
    rows.push(row(d, `FRIEND${d % 3}`, A, 40));
    rows.push(row(d - 1, A, `SHOP${d}`, 15));
    if (d % 24 === 2) rows.push(row(d - 1.5, A, `FRIEND${d % 3}`, 10));
  }
  return rows;
}
const transfersOf = (rows) => rows.map((r) => ({ txHash: r.tx, ts: r.ts, direction: r.to === A ? "in" : "out", token: "SOL", amount: r.amount, usd: r.usd, fromOwner: r.from, toOwner: r.to, mapped: true }));
/** strangers pay once, everything leaves the same day, nothing stays */
const collector = () => [1, 5, 9, 14, 20].flatMap((d, i) => [row(d, `STRANGER${i}`, A, 200), row(d - 0.1, A, "HUB", 200)]);

test("an ordinary life earns no warning and may arrive early", () => {
  const rows = ordinary(), g = evaluate(obs(life(rows), { transfers: transfersOf(rows) }));
  assert.equal(g.warning.level, "none", JSON.stringify(g.warning));
  assert.equal(g.decision, "shorten_floor", JSON.stringify(g.s.conditions.filter((c) => !c.pass)));
  assert.equal(g.hypothesis, "H1_person_with_history");
});

test("collecting from strangers is a strong warning, but never an automatic return", () => {
  const rows = collector(), g = evaluate(obs(life(rows), { transfers: transfersOf(rows), balanceUsd: 0 }));
  assert.equal(g.warning.level, "strong");
  assert.ok(ids(g.warning).includes("never_back") && ids(g.warning).includes("young"), ids(g.warning).join());
  assert.ok(g.warning.signs[0].points > 0, "what speaks against the address comes first");
  assert.equal(g.decision, "max");
  assert.equal(g.hypothesis, "H11_collects_from_strangers");
  const card = buildCard(g, []);
  const line = card.lines.find((x) => /^Hardly ever pays anyone back — 0 of 5 payers/.test(x.text));
  assert.ok(line?.txHashes.length > 0, "the sign points at the transactions it was read from");
  assert.match(card.advice, /used in scams/);
});

test("the same history of a business is not held against it for being paid once", () => {
  const w = weigh(obs(life(collector()), { kind: 1 }));
  assert.ok(!ids(w).includes("once") && !ids(w).includes("never_back"));
  const shop = [];
  for (let d = 1; d < 300; d += 2) { shop.push(row(d, `CUSTOMER${d}`, A, 35)); if (d % 10 === 1) shop.push(row(d - 0.5, A, "SUPPLIER", 120)); }
  assert.equal(weigh(obs(life(shop), { kind: 1, balanceUsd: 900 })).level, "none");
});

test("several tokens taken from people at once", () => {
  const theft = (who, d) => ["m1", "m2", "m3"].map((mint) => row(d, who, A, 5, { tx: `theft-${who}`, mint }));
  const l = life([...theft("V1", 3), ...theft("V2", 2)]);
  assert.equal(l.robbed, 2);
  const g = evaluate(obs(l));
  assert.equal(g.warning.level, "strong");
  assert.equal(g.hypothesis, "H9_takes_everything");
  // tokens given for something are a trade
  assert.equal(life([...theft("V1", 3), row(3, A, "V1", 20, { tx: "theft-V1" })]).robbed, 0);
});

test("dust sent to strangers, and copying the ends of a real address", () => {
  const l = life(Array.from({ length: 5 }, (_, i) => row(i, A, `T${i}`, 0.0001)));
  assert.equal(l.dustOut, 5);
  assert.equal(evaluate(obs(l)).hypothesis, "H10_imitator");
  assert.equal(evaluate(obs({ ...l, dustOut: 0, imitates: "ADDyyyEND" })).warning.level, "strong");
  assert.equal(looksLike("ADDaaaEND", "ADDbbbEND"), true);
  assert.equal(looksLike("ADDaaaEND", "ADDaaaEND"), false);
  assert.equal(looksLike("ADDaaaEND", "ADDbbbENX"), false);
});

test("exchanges, large services and deposit accounts are not judged like people", () => {
  const paysOut = Array.from({ length: 12 }, (_, i) => row(i + 1, A, `CUSTOMER${i}`, 300));
  assert.equal(weigh(obs(life([...collector(), ...paysOut]), { balanceUsd: 5_000_000 })).level, "none");
  assert.notEqual(weigh(obs(life(collector()), { balanceUsd: 5_000_000 })).level, "none", "a pot that never pays out is not an exchange");
  const deposit = life([1, 2, 3, 4, 5, 6].flatMap((d) => [row(d, "OWNER", A, 50), row(d - 0.1, A, "HOT", 50)]), { exit: { address: "HOT", valueUsd: 5e6, exchange: true } });
  const g = evaluate(obs(deposit, { balanceUsd: 0 }));
  assert.equal(g.warning.level, "none");
  assert.notEqual(g.decision, "shorten_floor", "a scammer can use an exchange too");
});

test("collecting is not a service, and many payers are not one person's deposit account", () => {
  // 40 people paid, nobody was ever paid: a large balance does not make it an exchange
  const pot = life(Array.from({ length: 40 }, (_, i) => row(1 + i, `V${i}`, A, 2000)));
  const w = weigh(obs(pot, { balanceUsd: 80_000 }));
  assert.equal(w.level, "strong", JSON.stringify(w));
  // several people pay an exchange account again and again
  const cashIn = life([1, 2, 3, 4, 5, 6].flatMap((d) => ["P1", "P2", "P3", "P4", "P5"].flatMap((p) => [row(d, p, A, 50), row(d - 0.1, A, "HOT", 50)])), { exit: { address: "HOT", valueUsd: 5e6, exchange: true } });
  assert.notEqual(weigh(obs(cashIn, { balanceUsd: 0 })).level, "none");
});

test("harm done to somebody is not cancelled by years of trading", () => {
  const rows = [];
  for (let d = 5; d < 800; d += 10) rows.push(row(d, "FRIEND", A, 50), row(d - 1, A, "FRIEND", 20), row(d - 2, A, `S${d}`, 20));
  const clean = weigh(obs(life(rows), { balanceUsd: 500 }));
  assert.equal(clean.level, "none");
  assert.ok(isOrdinaryLife(obs(life(rows), { balanceUsd: 500 }), clean));
  const l = { ...life(rows), robbed: 1, swaps: 60 };
  const w = weigh(obs(l, { balanceUsd: 500 }));
  assert.equal(w.level, "caution");
  assert.equal(isOrdinaryLife(obs(l, { balanceUsd: 500 }), w), false);
});

test("no history and own address: nothing is claimed", () => {
  const empty = evaluate(obs(life([]), { cgAgeDays: null, rpcAgeFloorDays: 0 }));
  assert.equal(empty.warning.level, "none");
  assert.equal(empty.hypothesis, "H4_fresh_quiet");
  assert.equal(empty.decision, "max");
  assert.equal(weigh(obs(life(collector()), { isSelf: true })).level, "none");
});

test("a warning or a long silence means no early arrival, whatever the other rules say", () => {
  const rows = ordinary(), l = life(rows), o = obs(l, { transfers: transfersOf(rows) });
  assert.equal(evaluate({ ...o, life: { ...l, robbed: 2 } }).decision, "max");
  assert.equal(evaluate({ ...o, life: { ...l, lastTs: NOW - 120 * DAY } }).decision, "max");
  assert.equal(evaluate({ ...o, releaseTs: NOW + 7200, life: { ...l, robbed: 2 } }).decision, "extend_max");
});

test("an unread balance is not an empty one", () => {
  assert.ok(!ids(weigh(obs(life(collector()), { balanceUsd: null }))).includes("empty"));
});

test("early arrival needs a clear majority of signs for a person, also for half of the wait", () => {
  const rows = ordinary(), l = life(rows), o = obs(l, { transfers: transfersOf(rows) });
  const w = weigh(o);
  assert.ok(w.points <= ORDINARY_POINTS, JSON.stringify(w));
  // the same life, but every payer came only once: not sure enough
  const g = evaluate({ ...o, life: { ...l, facts: { ...l.facts, onceShare: 1, usdFromOnce: 1, payPerPayer: 1 } } });
  assert.notEqual(g.decision, "shorten_floor");
  assert.notEqual(g.decision, "half");
});

test("the score depends on nothing but the facts, and every line shown is worth showing", () => {
  const o = obs(life(collector()), { balanceUsd: 0 });
  assert.deepEqual(weigh(o), weigh(structuredClone(o)));
  assert.ok(Number.isFinite(score(Array(26).fill(-1))) && Number.isFinite(score(Array(26).fill(1e9))));
  for (const s of weigh(o).signs) assert.ok(Math.abs(s.points) >= 0.2, `${s.id} ${s.points}`);
});

test("the facts of a small life, counted by hand", () => {
  const f = life([row(10, "P1", A, 100), row(9.5, A, "R1", 60), row(5, "P1", A, 100), row(5, "P2", A, 20), row(1, A, "P2", 10)]).facts;
  assert.equal(f.payers, 2);
  assert.equal(f.onceShare, 0.5);
  assert.equal(f.payPerPayer, 1.5);
  assert.ok(Math.abs(f.usdFromOnce - 20 / 220) < 1e-9);
  assert.equal(f.backShare, 0.5);
  assert.ok(Math.abs(f.usdNeverBack - 200 / 220) < 1e-9);
  assert.equal(f.payersBestWeek, 2);
  assert.equal(f.inQ50, 100);
  assert.ok(Math.abs(f.outQ90 - 55) < 1e-9);
  assert.equal(f.age, 9);
  assert.equal(f.receivers, 2);
  assert.ok(Math.abs(f.funderShare - 200 / 220) < 1e-9);
  assert.ok(Math.abs(f.sameAmount - 2 / 3) < 1e-9);
});

test("a business is paid early only if the same address would be as a person", () => {
  const good = obs(life(ordinary()), { balanceUsd: 500 });
  assert.equal(isOrdinaryLife({ ...good, kind: 1 }, weigh({ ...good, kind: 1 })), isOrdinaryLife(good, weigh(good)));
  assert.ok(isOrdinaryLife({ ...good, kind: 1 }, weigh({ ...good, kind: 1 })));
  const bad = obs(life(collector()), { balanceUsd: 0, kind: 1 });
  assert.ok(!isOrdinaryLife(bad, weigh(bad)));
});
