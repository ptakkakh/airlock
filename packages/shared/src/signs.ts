// Warning signs in the whole life of an address, not only its last days. Harm already done (people robbed of several
// tokens at once, dust sent to strangers, a copied address) is counted directly. Everything else is weighed by a small
// model learned from real addresses (model.ts), and a line of the warning says how much one group of facts moved its
// score. Signs can only warn and hold; they never return money.

import { DAY, MAINNET_USDC_MINT, NATIVE_MINT, T } from "./constants.js";
import { lifeFacts } from "./facts.js";
import { INPUTS, score, TYPICAL } from "./model.js";
import type { LifeRow, LifeStats, Observation, Sign, Warning } from "./types.js";

/** A transfer below this is dust: nobody pays with it, but poisoners send it to be seen in someone's history. */
export const DUST_USD = 0.05;
/** The smallest amount that counts as a payment. */
export const PAYMENT_USD = 0.5;
/** Dust means money: crumbs of some token are left over from swaps. */
const MONEY = new Set([NATIVE_MINT, MAINNET_USDC_MINT, "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB"]);

/** Two honest addresses sharing three characters at both ends is a one-in-billions coincidence. */
export const looksLike = (a: string, b: string) =>
  a !== b && a.slice(0, 3).toLowerCase() === b.slice(0, 3).toLowerCase() && a.slice(-3).toLowerCase() === b.slice(-3).toLowerCase();

/** Everything the signs need, reduced to numbers. `whole`: the rows are the complete history. */
export function lifeStats(address: string, rows: LifeRow[], whole: boolean): LifeStats {
  const seen = new Set<string>();
  const all = rows.filter((r) => {
    const k = `${r.tx}:${r.kind}:${r.from}:${r.to}:${r.mint}:${r.amount}`;
    return seen.has(k) ? false : (seen.add(k), true);
  }).sort((a, b) => a.ts - b.ts);
  const moves = all.filter((r) => r.kind === "transfer" && r.from !== r.to && (r.from === address || r.to === address));
  const byTx = new Map<string, LifeRow[]>();
  for (const r of moves) {
    const rs = byTx.get(r.tx);
    if (rs) rs.push(r); else byTx.set(r.tx, [r]);
  }
  const robbed = new Map<string, string>(), swaps = new Set<string>();
  for (const [tx, rs] of byTx) {
    const gave = rs.some((r) => r.from === address && r.usd >= PAYMENT_USD);
    if (rs.some((r) => r.from === address) && rs.some((r) => r.to === address)) swaps.add(tx);
    if (gave) continue;
    // several different tokens from one person in one transaction, with nothing given back
    const tokens = new Map<string, Set<string>>();
    for (const r of rs) if (r.to === address) tokens.set(r.from!, (tokens.get(r.from!) ?? new Set()).add(r.mint));
    for (const [who, mints] of tokens) if (mints.size >= 3) robbed.set(who, tx);
  }

  // a swap is not a payment: the pool gives back what it took
  const paidIn = moves.filter((r) => r.to === address && r.usd >= PAYMENT_USD && !swaps.has(r.tx));
  const paidOut = moves.filter((r) => r.from === address && r.usd >= PAYMENT_USD && !swaps.has(r.tx));

  // how much of what came in had left again within a day (first in, first out)
  const left = paidOut.map((r) => ({ ts: r.ts, usd: r.usd }));
  let inUsd = 0, gone24h = 0;
  for (const r of paidIn) {
    let need = r.usd;
    inUsd += r.usd;
    for (const o of left) {
      if (need <= 1e-9) break;
      if (o.usd <= 1e-9 || o.ts < r.ts) continue;
      if (o.ts > r.ts + DAY) break;
      const take = Math.min(need, o.usd);
      o.usd -= take; need -= take; gone24h += take;
    }
  }

  const payerDays = new Map<string, Set<number>>();
  for (const r of paidIn) payerDays.set(r.from!, (payerDays.get(r.from!) ?? new Set()).add(Math.floor(r.ts / DAY)));
  const targets = new Map<string, number>();
  for (const r of paidOut) targets.set(r.to!, (targets.get(r.to!) ?? 0) + r.usd);
  const outUsd = [...targets.values()].reduce((a, b) => a + b, 0);
  const top = [...targets].sort((a, b) => b[1] - a[1])[0];
  const dust = moves.filter((r) => r.from === address && MONEY.has(r.mint) && r.usd > 0 && r.usd < DUST_USD);
  const dustTo = [...new Set(dust.map((r) => r.to!))], gone = inUsd > 0 ? gone24h / inUsd : 0;
  const some = (rs: LifeRow[]) => [...new Set(rs.map((r) => r.tx))].slice(0, 12);

  return {
    rows: moves.length, whole,
    firstTs: moves[0]?.ts ?? null, lastTs: moves[moves.length - 1]?.ts ?? null,
    payments: paidIn.length, payouts: paidOut.length,
    payers: payerDays.size,
    oncePayers: [...payerDays.values()].filter((d) => d.size === 1).length,
    paidBack: [...payerDays.keys()].filter((p) => targets.has(p)).length,
    receivers: targets.size,
    usdIn: inUsd, usdOut: outUsd,
    gone24h: gone,
    topTarget: top?.[0] ?? null, topShare: top && outUsd > 0 ? top[1] / outUsd : 0,
    tokens: new Set(moves.map((r) => r.mint)).size,
    swaps: swaps.size, txCount: byTx.size,
    robbed: robbed.size,
    dustOut: dust.length, dustTo: dustTo.slice(0, 20),
    minted: new Set(all.filter((r) => r.kind === "mint" && r.to === address).map((r) => r.mint)).size,
    exit: null, imitates: null,
    txs: { robbed: [...robbed.values()].slice(0, 12), dust: some(dust), payments: some(paidIn), payouts: some(paidOut) },
    facts: lifeFacts(address, moves, paidIn, paidOut, swaps, gone, dustTo.length),
  };
}

/** Where a caution and a strong warning begin. Only a clearly ordinary life lets the money arrive early. */
export const CAUTION_POINTS = -1.1;
export const STRONG_POINTS = 1;
export const ORDINARY_POINTS = -2.5;
export const STILL_USED_DAYS = 90;

const usd = (n: number) => `$${n >= 100 || n === 0 ? Math.round(n) : Math.round(n * 100) / 100}`;
const days = (secs: number) => (secs < DAY ? "less than a day" : `${Math.round(secs / DAY)} d`);
const few = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** An exchange or a service with many customers: strangers pay it once as a matter of course, and it pays many people too. */
export const isLargeService = (l: LifeStats, balanceUsd: number | null) =>
  l.receivers >= 10 && ((balanceUsd ?? 0) >= T.exchangeMinBalanceUsd || ((balanceUsd ?? 0) >= 50_000 && (l.payers >= 30 || l.receivers >= 100)));

/** One to three payers again and again, and all of it goes on to one exchange: somebody's deposit account. With more payers it may be how a scammer cashes in. */
export const isExchangeDeposit = (l: LifeStats) =>
  l.exit?.exchange === true && l.receivers === 1 && l.payers <= 3 && l.payments >= 2.5 * l.payers;

/** Signs of harm done to somebody. Years of ordinary use do not cancel them: such an address is never silent and never early. */
const HARM = new Set(["robbed", "imitates", "dust"]);
const didHarm = (signs: Sign[]) => signs.some((s) => HARM.has(s.id));

// a business is asked fewer questions for a warning, but has to pass all of them to be paid early
export const isOrdinaryLife = (obs: Observation, w: Warning) =>
  !!obs.life && obs.life.rows > 0 && (obs.kind === 0 ? w : weigh({ ...obs, kind: 0 })).points <= ORDINARY_POINTS && !didHarm(w.signs) && !isLargeService(obs.life, obs.balanceUsd) && !isExchangeDeposit(obs.life);

/** Facts that answer one question together. A business is not asked the first two: strangers pay a shop once as a matter of course. */
const ASKED: Record<string, readonly string[]> = {
  payers: ["onceShare", "usdFromOnce", "payPerPayer", "sameAmount", "payers", "payersBestWeek", "strangers20"],
  back: ["backShare", "usdNeverBack", "receivers"],
  time: ["age", "maxGap", "dayDensity", "txPerDay", "txs", "hours"],
  swaps: ["swapShare", "swaps", "swapDays"],
  flow: ["gone24h", "kept", "funderShare"],
  amounts: ["outQ90", "inQ50", "inSpread"],
  crumbs: ["dustTo"],
};
/** A question that moves the score by less than this is not worth a line. */
const WORTH_A_LINE = 0.2;

/**
 * What speaks for and against an address. The score comes from the whole life at once (model.ts). Each line then says how
 * much of it is due to one question: the score as it is, less the score if that answer were a typical person's.
 */
export function weigh(obs: Observation): Warning {
  const l = obs.life, bal = obs.balanceUsd;
  const signs: Sign[] = [];
  if (!l || obs.isSelf) return { level: "none", points: 0, signs };
  const add = (when: boolean, id: string, points: number, label: string, detail: string, txHashes: string[] = []) => {
    if (when) signs.push({ id, label, detail, points: Math.round(points * 100) / 100, txHashes });
  };
  const person = obs.kind === 0, n = l.payers;
  const age = l.firstTs !== null && l.lastTs !== null ? l.lastTs - l.firstTs : 0;

  add(l.robbed >= 1, "robbed", l.robbed >= 2 ? 6 : 3, "People handed over several tokens at once and got nothing", `${l.robbed} ${l.robbed === 1 ? "person" : "people"}`, l.txs.robbed);
  add(l.imitates !== null, "imitates", 5, "Its first and last characters copy an address that others really pay", few(l.imitates ?? ""), l.txs.dust);
  add(l.swaps === 0 && ((l.dustOut >= 5 && l.usdIn < 5) || (l.dustOut >= 20 && n <= 2)), "dust", 3, "Sends crumbs to strangers", `${l.dustOut} transfers`, l.txs.dust);
  const harm = signs.reduce((a, s) => a + s.points, 0);

  const busy = l.payments + l.payouts + l.dustOut > 0;
  if (!busy || isLargeService(l, bal) || isExchangeDeposit(l)) return { level: harm > 0 ? "strong" : "none", points: harm, signs };

  const facts = INPUTS.map((k) => (k === "kept" ? (bal === null ? -1 : bal / (l.usdIn + 1)) : l.facts[k]));
  const typical = (group: string, from: readonly number[]) => from.map((x, i) => (ASKED[group]!.includes(INPUTS[i]!) ? TYPICAL[i]! : x));
  const asked = person ? facts : typical("back", typical("payers", facts));
  const total = score(asked);
  const due = (group: string) => total - score(typical(group, asked));
  /** the first line whose words are true for this address, on the side the answer pushes to */
  const say = (group: string, against: [boolean, string, string, string, string[]?][], forIt: [boolean, string, string, string, string[]?][]) => {
    const d = due(group);
    if (Math.abs(d) < WORTH_A_LINE) return;
    const line = (d > 0 ? against : forIt).find(([is]) => is);
    if (line) add(true, line[1], d, line[2], line[3], line[4]);
  };

  if (person) {
    say("payers", [
      [n >= 15 && l.paidBack <= 0.35 * n, "crowd", "Many different people pay it, few get anything back", `${l.paidBack} of ${n} payers`, l.txs.payments],
      [n >= 2 && l.oncePayers >= 0.65 * n, "once", "Most people paid it only once", `${l.oncePayers} of ${n} payers`, l.txs.payments],
      [true, "payers", "Is not paid the way ordinary people are", `${l.payments} payments from ${n}`, l.txs.payments],
    ], [
      [l.payments >= 2.5 * Math.max(1, n), "regulars", "The same people pay it again and again", `${l.payments} payments from ${n}`, l.txs.payments],
      [true, "paid_normally", "Is paid the way ordinary people are", `${l.payments} payments from ${n}`, l.txs.payments],
    ]);
    say("back", [
      [l.payouts === 0, "never_paid", "Has never paid anyone", `${l.payments} payments received`, l.txs.payments],
      [n >= 2 && l.paidBack <= 0.1 * n, "never_back", "Hardly ever pays anyone back", `${l.paidBack} of ${n} payers`, l.txs.payments],
    ], [
      [n >= 2 && l.paidBack > 0.35 * n, "mutual", "Pays back the people who pay it", `${l.paidBack} of ${n} payers`, l.txs.payouts],
      [l.receivers >= 10, "many_receivers", "Pays many different addresses", `${l.receivers}`, l.txs.payouts],
    ]);
  }
  say("time", [
    [age < 7 * DAY, "short_life", "Used for less than a week", days(age)],
    [age < 60 * DAY, "young", "Used for less than two months", days(age)],
    [true, "rhythm", "Is not used the way people use a wallet", `${l.txCount} transactions in ${days(age)}`],
  ], [
    [age > 365 * DAY, "long_life", "Used for more than a year", days(age)],
    [true, "calm", "Is used the way people use a wallet", `${l.txCount} transactions in ${days(age)}`],
  ]);
  say("swaps", [[l.swaps < 0.1 * l.txCount, "no_swaps", "Hardly ever trades tokens", `${l.swaps} swaps`]], [[l.swaps > 0, "swaps", "Trades tokens like an ordinary user", `${l.swaps} swaps`]]);
  say("flow", [
    [bal !== null && l.usdIn >= 20 && bal <= 0.02 * l.usdIn, "empty", "Keeps nothing of what it receives", `${usd(bal ?? 0)} left of ${usd(l.usdIn)}`, l.txs.payouts],
    [l.usdIn >= 20 && l.gone24h >= 0.9, "passes_on", "Sends the money on within a day", `${Math.round(l.gone24h * 100)}%`, l.txs.payouts],
    [l.payouts > 0 && l.topShare >= 0.95, "one_target", "Passes nearly everything to one address", few(l.topTarget ?? ""), l.txs.payouts],
  ], [[bal !== null && bal > 0.02 * l.usdIn, "keeps", "Keeps part of what it receives", `${usd(bal ?? 0)} left of ${usd(l.usdIn)}`]]);
  say("amounts", [[true, "amounts", "Moves unusual amounts", `usually ${usd(l.facts.inQ50)} in`, l.txs.payments]], [[true, "usual_amounts", "Moves ordinary amounts", `usually ${usd(l.facts.inQ50)} in`]]);
  say("crumbs", [[l.dustOut > 0, "crumbs", "Has sent very small amounts to others", `${l.dustOut} transfers`, l.txs.dust]], []);

  signs.sort((a, b) => Number(HARM.has(b.id)) - Number(HARM.has(a.id)) || b.points - a.points);
  const points = Math.round((total + harm) * 100) / 100;
  // half of the picture is missing for a business and nothing here was learned from shops, so it takes more to say anything
  const strong = harm >= 5 || (harm > 0 && total > ORDINARY_POINTS) || (person && total >= STRONG_POINTS);
  return { level: strong ? "strong" : harm > 0 || total >= (person ? CAUTION_POINTS : STRONG_POINTS) ? "caution" : "none", points, signs };
}
