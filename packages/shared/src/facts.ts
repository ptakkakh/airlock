// What a whole life says in numbers: who pays, how often, what stays, how the address is used. No single number
// proves anything; `curves.ts` says how much each one speaks for or against, `signs.ts` puts them together.

import { DAY } from "./constants.js";
import type { LifeRow } from "./types.js";

export const FACTS = [
  "onceShare", "usdFromOnce", "payPerPayer", "sameAmount", "backShare", "usdNeverBack",
  "payers", "payersBestWeek", "strangers20", "age", "maxGap", "dayDensity", "txPerDay", "txs", "hours",
  "swapShare", "swaps", "swapDays", "gone24h", "funderShare", "outQ90", "inQ50", "inSpread", "receivers", "dustTo",
] as const;
export type Fact = (typeof FACTS)[number];
export type Facts = Record<Fact, number>;

/** Linear between the two nearest values, like every statistics package. */
function quantile(xs: number[], p: number) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b), at = (s.length - 1) * p, lo = Math.floor(at);
  return s[lo]! + (s[Math.min(lo + 1, s.length - 1)]! - s[lo]!) * (at - lo);
}

/** `moves`: every transfer, oldest first; `paidIn` and `paidOut`: payments without swaps. -1: the question makes no sense here. */
export function lifeFacts(address: string, moves: LifeRow[], paidIn: LifeRow[], paidOut: LifeRow[], swaps: Set<string>, gone24h: number, dustTo: number): Facts {
  const first = moves[0]?.ts ?? 0, last = moves[moves.length - 1]?.ts ?? 0, age = (last - first) / DAY;
  const dayOf = (r: LifeRow) => Math.floor(r.ts / DAY);
  const active = [...new Set(moves.map(dayOf))].sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 1; i < active.length; i++) maxGap = Math.max(maxGap, active[i]! - active[i - 1]!);
  const txs = new Set(moves.map((r) => r.tx)).size;

  const payers = new Map<string, { usd: number; first: number; days: Set<number> }>();
  let usdIn = 0;
  for (const r of paidIn) {
    const p = payers.get(r.from!) ?? { usd: 0, first: r.usd, days: new Set<number>() };
    p.usd += r.usd; p.days.add(dayOf(r)); usdIn += r.usd;
    payers.set(r.from!, p);
  }
  const receivers = new Set(paidOut.map((r) => r.to!));
  const n = payers.size, share = (usd: number) => (usdIn > 0 ? usd / usdIn : -1);
  let once = 0, usdOnce = 0, back = 0, usdNever = 0, strangers20 = 0;
  for (const [who, p] of payers) {
    if (p.days.size === 1) { once++; usdOnce += p.usd; }
    if (receivers.has(who)) back++; else usdNever += p.usd;
    if (p.first >= 20) strangers20++;
  }
  let bestWeek = 0;
  const inWeek = new Map<string, number>();
  for (let i = 0, j = 0; j < paidIn.length; j++) {
    inWeek.set(paidIn[j]!.from!, (inWeek.get(paidIn[j]!.from!) ?? 0) + 1);
    for (; paidIn[j]!.ts - paidIn[i]!.ts > 7 * DAY; i++) {
      const k = paidIn[i]!.from!, c = inWeek.get(k)! - 1;
      if (c) inWeek.set(k, c); else inWeek.delete(k);
    }
    bestWeek = Math.max(bestWeek, inWeek.size);
  }
  const amounts = new Map<string, number>();
  for (const r of paidIn) amounts.set(r.amount.toFixed(6), (amounts.get(r.amount.toFixed(6)) ?? 0) + 1);
  const logs = paidIn.map((r) => Math.log(r.usd + 1)), mean = logs.reduce((a, b) => a + b, 0) / (logs.length || 1);

  // people act at many hours of the day but not evenly; a script or a one-evening job does not
  const hour = new Map<number, number>();
  let sent = 0;
  for (const r of moves) if (r.from === address) { const h = Math.floor(r.ts / 3600) % 24; hour.set(h, (hour.get(h) ?? 0) + 1); sent++; }
  const hours = -[...hour.values()].reduce((a, c) => a + (c / sent) * Math.log(c / sent), 0) || 0;
  const funder = moves[0]?.to === address ? moves[0]!.from : null;

  return {
    onceShare: n ? once / n : -1, usdFromOnce: share(usdOnce), payPerPayer: n ? paidIn.length / n : 0,
    sameAmount: paidIn.length ? Math.max(...amounts.values()) / paidIn.length : -1,
    backShare: n ? back / n : -1, usdNeverBack: share(usdNever),
    payers: n, payersBestWeek: bestWeek, strangers20,
    age, maxGap, dayDensity: active.length / (age + 1), txPerDay: txs / (age + 1), txs, hours,
    swapShare: txs ? swaps.size / txs : -1, swaps: swaps.size,
    swapDays: new Set(moves.filter((r) => swaps.has(r.tx)).map(dayOf)).size,
    gone24h: usdIn > 0 ? gone24h : -1,
    funderShare: funder ? share(payers.get(funder)?.usd ?? 0) : -1,
    outQ90: quantile(paidOut.map((r) => r.usd), 0.9), inQ50: quantile(paidIn.map((r) => r.usd), 0.5),
    inSpread: logs.length ? Math.sqrt(logs.reduce((a, x) => a + (x - mean) ** 2, 0) / logs.length) : 0,
    receivers: receivers.size, dustTo,
  };
}
