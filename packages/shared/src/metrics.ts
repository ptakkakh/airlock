// Deterministic metrics computed from owner-mapped CoinGecko transfers.
// Every metric carries the tx hashes it was computed from, so each number on a card is traceable.

import { DAY, T } from "./constants.js";
import type { Metric, Observation, Transfer } from "./types.js";

export interface SweepPair {
  inTx: string;
  inTs: number;
  amount: number;
  swept: number;
  /** seconds until ≥90% of this inflow left the address; null = never within the horizon */
  sweepSecs: number | null;
  outTxs: string[];
  targets: string[];
}

export interface ComputedMetrics {
  in24: Transfer[];
  out24: Transfer[];
  distinctOwners24: string[];
  firstTimeOwners24: string[];
  firstTimeRatio24: number;
  unmapped24: number;
  pairs24: SweepPair[];
  allSwept90_24: boolean;
  sweepMedianSecs24: number | null;
  sweepTargets24: string[];
  newSenders7d: string[];
  sweepMedianSecs7d: number | null;
  outflowsNonHub: Transfer[];
  topHub: string | null;
  returningPayers: string[];
  activeDays: number;
  historyDays: number | null;
  oldTsSenders30d: string[];
  h7: boolean;
  list: Metric[];
}

export function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

const dayOf = (ts: number) => Math.floor(ts / DAY);

/** FIFO pairing of inflows with later outflows within the sweep horizon. */
export function pairSweeps(inflows: Transfer[], outflows: Transfer[]): SweepPair[] {
  const outs = [...outflows].sort((a, b) => a.ts - b.ts).map((o) => ({ o, left: o.amount }));
  const ins = [...inflows].sort((a, b) => a.ts - b.ts);
  const pairs: SweepPair[] = [];
  for (const i of ins) {
    let need = i.amount;
    let swept = 0;
    let sweepSecs: number | null = null;
    const outTxs: string[] = [];
    const targets = new Set<string>();
    for (const slot of outs) {
      if (need <= 1e-9) break;
      if (slot.left <= 1e-9) continue;
      if (slot.o.ts < i.ts) continue;
      if (slot.o.ts > i.ts + T.sweepHorizonSecs) break;
      const take = Math.min(need, slot.left);
      slot.left -= take;
      need -= take;
      swept += take;
      outTxs.push(slot.o.txHash);
      targets.add(slot.o.toOwner);
      if (sweepSecs === null && i.amount > 0 && swept / i.amount >= T.r1MinSweptRatio) {
        sweepSecs = slot.o.ts - i.ts;
      }
    }
    pairs.push({ inTx: i.txHash, inTs: i.ts, amount: i.amount, swept, sweepSecs, outTxs, targets: [...targets] });
  }
  return pairs;
}

const uniq = <X>(xs: X[]) => [...new Set(xs)];

export function computeMetrics(obs: Observation): ComputedMetrics {
  const { now, transfers } = obs;
  const ins = transfers.filter((t) => t.direction === "in");
  const outs = transfers.filter((t) => t.direction === "out");

  // --- last 24h funnel ---
  const in24 = ins.filter((t) => t.ts >= now - DAY);
  const out24 = outs.filter((t) => t.ts >= now - DAY);
  const mapped24 = in24.filter((t) => t.mapped);
  const distinctOwners24 = uniq(mapped24.map((t) => t.fromOwner));
  const priorSenders = new Set(ins.filter((t) => t.ts < now - DAY).map((t) => t.fromOwner));
  const firstTimeOwners24 = distinctOwners24.filter((o) => !priorSenders.has(o));
  const firstTimeRatio24 = distinctOwners24.length ? firstTimeOwners24.length / distinctOwners24.length : 0;

  const pairs24 = pairSweeps(in24, outs.filter((t) => t.ts >= now - DAY - 1));
  const allSwept90_24 = pairs24.length > 0 && pairs24.every((p) => p.amount > 0 && p.swept / p.amount >= T.r1MinSweptRatio);
  const sweepMedianSecs24 = median(pairs24.map((p) => p.sweepSecs ?? Number.POSITIVE_INFINITY));
  const sweepTargets24 = uniq(pairs24.flatMap((p) => p.targets));

  // --- last 7 days ---
  const in7 = ins.filter((t) => t.ts >= now - 7 * DAY);
  const before7 = new Set(ins.filter((t) => t.ts < now - 7 * DAY).map((t) => t.fromOwner));
  const newSenders7d = uniq(in7.filter((t) => t.mapped && !before7.has(t.fromOwner)).map((t) => t.fromOwner));
  const pairs7 = pairSweeps(in7, outs.filter((t) => t.ts >= now - 7 * DAY));
  const sweepMedianSecs7d = median(pairs7.map((p) => p.sweepSecs ?? Number.POSITIVE_INFINITY));

  // --- ordinary behaviour (whole available history) ---
  const targetCounts = new Map<string, number>();
  for (const o of outs) targetCounts.set(o.toOwner, (targetCounts.get(o.toOwner) ?? 0) + 1);
  const topHub = [...targetCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const outflowsNonHub = outs.filter((o) => o.toOwner !== topHub);
  const payerDays = new Map<string, Set<number>>();
  for (const i of ins) {
    if (!i.mapped) continue;
    const s = payerDays.get(i.fromOwner) ?? new Set<number>();
    s.add(dayOf(i.ts));
    payerDays.set(i.fromOwner, s);
  }
  const returningPayers = [...payerDays.entries()].filter(([, d]) => d.size >= 2).map(([o]) => o);
  const activeDays = new Set(transfers.map((t) => dayOf(t.ts))).size;
  const oldest = transfers.length ? Math.min(...transfers.map((t) => t.ts)) : null;
  const historyDays = obs.cgAgeDays ?? (oldest !== null ? (now - oldest) / DAY : null);

  // --- H7: old address, sudden funnel vs calm previous 30 days ---
  const oldTsSenders30d = uniq(
    ins.filter((t) => t.ts < now - DAY && t.ts >= now - 31 * DAY && t.mapped).map((t) => t.fromOwner),
  );
  const isOld = (obs.cgAgeDays ?? 0) >= T.shortenMinAgeDays || (obs.rpcAgeFloorDays ?? 0) >= T.shortenMinAgeDays;
  const h7 = isOld && firstTimeOwners24.length >= 3 && oldTsSenders30d.length <= 1;

  const txs = (ts: Transfer[]) => ts.map((t) => t.txHash);
  const list: Metric[] = [
    { id: "distinct_owners_24h", value: distinctOwners24.length, txHashes: txs(mapped24) },
    { id: "first_time_owners_24h", value: firstTimeOwners24.length, txHashes: txs(mapped24.filter((t) => firstTimeOwners24.includes(t.fromOwner))) },
    { id: "unmapped_inflows_24h", value: in24.length - mapped24.length, txHashes: txs(in24.filter((t) => !t.mapped)) },
    { id: "sweep_median_secs_24h", value: finiteOrNull(sweepMedianSecs24), txHashes: pairs24.flatMap((p) => [p.inTx, ...p.outTxs]) },
    { id: "swept_90_all_24h", value: allSwept90_24, txHashes: pairs24.map((p) => p.inTx) },
    { id: "sweep_targets_24h", value: sweepTargets24.length, txHashes: pairs24.flatMap((p) => p.outTxs) },
    { id: "new_senders_7d", value: newSenders7d.length, txHashes: txs(in7.filter((t) => newSenders7d.includes(t.fromOwner))) },
    { id: "sweep_median_secs_7d", value: finiteOrNull(sweepMedianSecs7d), txHashes: pairs7.flatMap((p) => [p.inTx, ...p.outTxs]) },
    { id: "outflows_non_hub", value: outflowsNonHub.length, txHashes: txs(outflowsNonHub) },
    { id: "returning_payers", value: returningPayers.length, txHashes: txs(ins.filter((t) => returningPayers.includes(t.fromOwner))) },
    { id: "active_days", value: activeDays, txHashes: txs(transfers).slice(0, 20) },
    { id: "balance_usd", value: obs.balanceUsd, txHashes: [] },
    { id: "cg_age_days", value: obs.cgAgeDays === null ? null : round1(obs.cgAgeDays), txHashes: oldest !== null ? [transfers.find((t) => t.ts === oldest)!.txHash] : [] },
    { id: "rpc_age_floor_days", value: obs.rpcAgeFloorDays === null ? null : round1(obs.rpcAgeFloorDays), txHashes: [] },
    { id: "history_days", value: historyDays === null ? null : round1(historyDays), txHashes: [] },
    { id: "h7_rhythm_change", value: h7, txHashes: txs(mapped24) },
  ];
  for (const h of obs.hubs) {
    list.push({ id: `hub:${h.address}:value_usd`, value: h.totalValueUsd, txHashes: h.txHashes });
    list.push({ id: `hub:${h.address}:held_ratio`, value: h.heldRatio === null ? null : round2(h.heldRatio), txHashes: h.txHashes });
    list.push({ id: `hub:${h.address}:young_feeders`, value: h.youngFeeders, txHashes: h.txHashes });
    list.push({ id: `hub:${h.address}:senders_7d`, value: h.senders7d, txHashes: h.txHashes });
  }
  if (obs.contact) {
    list.push({ id: "contact_alive", value: obs.contact.alive, txHashes: obs.contact.txHashes });
    list.push({ id: "contact_linked", value: obs.contact.linked, txHashes: obs.contact.txHashes });
  }

  return {
    in24, out24, distinctOwners24, firstTimeOwners24, firstTimeRatio24, unmapped24: in24.length - mapped24.length,
    pairs24, allSwept90_24, sweepMedianSecs24, sweepTargets24, newSenders7d, sweepMedianSecs7d,
    outflowsNonHub, topHub, returningPayers, activeDays, historyDays, oldTsSenders30d, h7, list,
  };
}

const finiteOrNull = (x: number | null) => (x === null || !Number.isFinite(x) ? null : Math.round(x));
const round1 = (x: number) => Math.round(x * 10) / 10;
const round2 = (x: number) => Math.round(x * 100) / 100;
