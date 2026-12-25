import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluate, pairSweeps, validateLlmText, canonicalize, evidenceHash } from "../dist/index.js";

const NOW = 1_797_000_000;
const DAY = 86400;
let n = 0;
const tx = () => `tx${++n}`;
const R = "RECIPIENT";

function base(over = {}) {
  return {
    recipient: R, now: NOW, isSelf: false, kind: 0,
    createdTs: NOW - 60, floorTs: NOW, maxTs: NOW + 1140, releaseTs: NOW + 1140,
    transfers: [], balanceUsd: 0, balancesUpdatedAt: NOW - 60,
    cgAgeDays: null, rpcAgeFloorDays: null, cgHistoryStart: NOW - 400 * DAY,
    hubs: [], contact: null,
    completeness: { allCallsOk: true, paginationComplete: true, budgetExceeded: false, canaryMissingInCg: false },
    previousR1PassTs: null,
    ...over,
  };
}
const tin = (ts, from, amount = 10) => ({ txHash: tx(), ts, direction: "in", token: "USDC", amount, usd: amount, fromOwner: from, toOwner: R, mapped: true });
const tout = (ts, to, amount = 10) => ({ txHash: tx(), ts, direction: "out", token: "USDC", amount, usd: amount, fromOwner: R, toOwner: to, mapped: true });

function mama() {
  // 2 years old, salary from the same employer monthly, pays rent to a few places, keeps a balance
  const t = [];
  for (let k = 1; k <= 8; k++) {
    t.push(tin(NOW - k * 30 * DAY, "EMPLOYER", 1500));
    t.push(tout(NOW - k * 30 * DAY + 3 * DAY, "LANDLORD", 800));
    t.push(tout(NOW - k * 30 * DAY + 5 * DAY, `SHOP${k % 3}`, 100));
  }
  return base({ transfers: t, balanceUsd: 2400, cgAgeDays: 400, rpcAgeFloorDays: 700 });
}

function mule(prev = null) {
  const t = [];
  for (let k = 0; k < 6; k++) {
    const ts = NOW - 40 * 60 + k * 6 * 60;
    t.push(tin(ts, `VICTIM${k}`, 2));
    t.push(tout(ts + 180, "HUB", 2));
  }
  return base({
    transfers: t, balanceUsd: 0, cgAgeDays: 0.1, rpcAgeFloorDays: 0.1, cgHistoryStart: NOW - 13 * DAY,
    hubs: [{ address: "HUB", totalValueUsd: 0, senders7d: 8, heldRatio: 0, youngFeeders: 1, txHashes: ["hubtx"] }],
    previousR1PassTs: prev,
  });
}

test("honest recipient with ordinary history → land early (floor)", () => {
  const g = evaluate(mama());
  assert.equal(g.d.pass, true);
  assert.equal(g.s.pass, true, JSON.stringify(g.s.conditions));
  assert.equal(g.decision, "shorten_floor");
  assert.equal(g.targetTs, NOW);
});

test("brand-new silent address → hold to max, never refund", () => {
  const g = evaluate(base({ transfers: [], cgAgeDays: null, rpcAgeFloorDays: 0 }));
  assert.equal(g.decision, "max");
  assert.equal(g.hypothesis, "H4_fresh_quiet");
});

test("mule pattern → refund only on the second evaluation ≥10 min apart", () => {
  const first = evaluate(mule());
  assert.equal(first.decision, "refund_pending", JSON.stringify(first.r1.conditions.filter((c) => !c.pass)));
  const tooSoon = evaluate(mule(NOW - 5 * 60));
  assert.equal(tooSoon.decision, "refund_pending");
  const second = evaluate(mule(NOW - 11 * 60));
  assert.equal(second.decision, "refund");
  assert.equal(second.hypothesis, "H6_aggregating_mule");
});

test("mule-like but sent to a business → never auto-refund", () => {
  const g = evaluate({ ...mule(NOW - 20 * 60), kind: 1 });
  assert.notEqual(g.decision, "refund");
  assert.notEqual(g.decision, "refund_pending");
});

test("mule pattern but sweeping into an exchange-sized wallet → no refund", () => {
  const o = mule(NOW - 20 * 60);
  o.hubs = [{ address: "HUB", totalValueUsd: 50_000_000, senders7d: 90_000, heldRatio: 0.9, youngFeeders: 0, txHashes: [] }];
  const g = evaluate(o);
  assert.equal(g.decision, "max");
});

test("new freelancer who keeps earnings → no refund", () => {
  const o = mule(NOW - 20 * 60);
  o.hubs = [{ address: "HUB", totalValueUsd: 900, senders7d: 2, heldRatio: 0.95, youngFeeders: 0, txHashes: [] }];
  assert.equal(evaluate(o).decision, "max");
});

test("incomplete data (CG behind RPC) → no shorten; previously shortened → extend to max", () => {
  const o = mama();
  o.completeness.canaryMissingInCg = true;
  assert.equal(evaluate(o).decision, "max");
  o.releaseTs = NOW + 30;
  const g = evaluate(o);
  assert.equal(g.decision, "extend_max");
  assert.equal(g.targetTs, o.maxTs);
});

test("withdrawal to yourself → always max", () => {
  const o = mama();
  o.isSelf = true;
  assert.equal(evaluate(o).decision, "max");
});

test("old address with a sudden funnel (H7) → no shorten", () => {
  const o = mama();
  for (let k = 0; k < 4; k++) o.transfers.push(tin(NOW - 3600 + k * 60, `NEW${k}`, 5), tout(NOW - 3600 + k * 60 + 60, "X", 5));
  const g = evaluate(o);
  assert.notEqual(g.decision, "shorten_floor");
});

test("sweep pairing is FIFO within horizon", () => {
  const p = pairSweeps([tin(100, "A", 10)], [tout(160, "H", 5), tout(400, "H", 5)]);
  assert.equal(p[0].swept, 10);
  assert.equal(p[0].sweepSecs, 300);
});

test("LLM text validator rejects invented numbers", () => {
  const ms = [{ id: "distinct_owners_24h", value: 6, txHashes: [] }];
  assert.equal(validateLlmText("6 different people paid", ms), true);
  assert.equal(validateLlmText("7 different people paid", ms), false);
});

test("canonical JSON is key-order independent", () => {
  assert.equal(canonicalize({ b: 1, a: [2, { d: 1, c: 2 }] }), canonicalize({ a: [2, { c: 2, d: 1 }], b: 1 }));
  assert.equal(evidenceHash({ a: 1 }).hex.length, 64);
});

test("no transfers with incomplete data is 'unknown', not 'brand-new address'", () => {
  const ok = { allCallsOk: true, paginationComplete: true, budgetExceeded: false, canaryMissingInCg: false };
  assert.equal(evaluate(base({ completeness: ok })).hypothesis, "H4_fresh_quiet");
  for (const bad of [{ allCallsOk: false }, { paginationComplete: false }, { budgetExceeded: true }, { canaryMissingInCg: true }]) {
    const g = evaluate(base({ completeness: { ...ok, ...bad } }));
    assert.equal(g.hypothesis, "unknown", JSON.stringify(bad));
    assert.equal(g.decision, "max");
  }
});
