// Deterministic gates D (data completeness), S (shorten), HALF and R1 (auto-refund).
// Every condition that is not met OR could not be computed is false. The LLM cannot bypass these.

import { DAY, T } from "./constants.js";
import { computeMetrics, type ComputedMetrics } from "./metrics.js";
import { isExchangeDeposit, isLargeService, isOrdinaryLife, STILL_USED_DAYS, weigh } from "./signs.js";
import type { Condition, GateResult, Hypothesis, Observation, Warning } from "./types.js";

const c = (id: string, label: string, pass: boolean, metricIds: string[] = []): Condition => ({ id, label, pass, metricIds });

export function gateD(obs: Observation): Condition[] {
  const balFresh = obs.balancesUpdatedAt !== null && obs.now - obs.balancesUpdatedAt < T.balancesMaxAgeSecs;
  return [
    c("D1", "All history calls returned 200", obs.completeness.allCallsOk),
    c("D2", "Pagination finished within budget", obs.completeness.paginationComplete && !obs.completeness.budgetExceeded),
    c("D3", "History is not behind the chain (freshness canary)", !obs.completeness.canaryMissingInCg),
    c("D4", "Balances refreshed < 15 min ago", balFresh, ["balance_usd"]),
  ];
}

function isExchangeSized(h: Observation["hubs"][number]): boolean | null {
  if (h.totalValueUsd === null && h.senders7d === null) return null;
  return (h.totalValueUsd ?? 0) >= T.exchangeMinBalanceUsd || (h.senders7d ?? 0) >= T.exchangeMinSenders7d;
}

export function gateS(obs: Observation, m: ComputedMetrics, dPass: boolean, warning: Warning): Condition[] {
  const cgReaches90 = obs.now - obs.cgHistoryStart >= T.shortenMinAgeDays * DAY;
  const agePass =
    (obs.cgAgeDays !== null && obs.cgAgeDays >= T.shortenMinAgeDays) ||
    (!cgReaches90 && obs.rpcAgeFloorDays !== null && obs.rpcAgeFloorDays >= T.shortenMinAgeDays);
  const bal = obs.balanceUsd;
  const ordinary =
    (m.outflowsNonHub.length >= T.ordinaryMinOutflowsNonHub && bal !== null && bal >= T.ordinaryMinBalanceUsd) ||
    m.returningPayers.length >= T.ordinaryMinReturningPayers ||
    m.activeDays >= T.ordinaryMinActiveDays;
  const noSweep =
    (m.sweepMedianSecs7d === null || m.sweepMedianSecs7d >= T.sweepMedianSafeSecs) ||
    (bal !== null && bal >= T.ordinaryMinBalanceUsd);
  return [
    c("S1", "Complete data and not a withdrawal to yourself", dPass && !obs.isSelf),
    c("S2", "Address active for at least 90 days", agePass, ["cg_age_days", "rpc_age_floor_days"]),
    c("S3", "Ordinary behaviour in the wallet history", ordinary, ["outflows_non_hub", "returning_payers", "active_days", "balance_usd"]),
    c("S4", "Few first-time senders in 7 days and no sweeping", m.newSenders7d.length < T.newSenders7dMax && noSweep, ["new_senders_7d", "sweep_median_secs_7d", "balance_usd"]),
    c("S5", "Continuity with the known contact address", obs.contact === null || obs.contact.linked, obs.contact ? ["contact_linked"] : []),
    c("S6", "No sudden change of rhythm on an old address", !m.h7, ["h7_rhythm_change"]),
    // only a source that can read a whole history is asked for this
    ...(obs.life === undefined || obs.life === null ? [] : [
      c("S7", "The whole history speaks for an ordinary person who still uses the address",
        isOrdinaryLife(obs, warning) && (obs.life.lastTs ?? 0) >= obs.now - STILL_USED_DAYS * DAY),
    ]),
  ];
}

export function gateR1(obs: Observation, m: ComputedMetrics, dPass: boolean): Condition[] {
  const targets = m.sweepTargets24;
  const hubFacts = targets.map((t) => obs.hubs.find((h) => h.address === t));
  const allHubsKnown = targets.length > 0 && hubFacts.every((h) => h !== undefined);
  const noneExchange = allHubsKnown && hubFacts.every((h) => isExchangeSized(h!) === false);
  const aggregating =
    allHubsKnown &&
    hubFacts.every(
      (h) => (h!.heldRatio !== null && h!.heldRatio < T.hubMaxHeldRatio) || (h!.youngFeeders !== null && h!.youngFeeders >= T.hubMinYoungFeeders),
    );
  const hubIds = targets.flatMap((t) => [`hub:${t}:value_usd`, `hub:${t}:senders_7d`, `hub:${t}:held_ratio`, `hub:${t}:young_feeders`]);
  return [
    c("R1.1", "Complete data, sent to a person, window still open", dPass && !obs.isSelf && obs.now < obs.releaseTs && obs.kind === 0),
    c("R1.2", "Address younger than 14 days (history and RPC)",
      obs.cgAgeDays !== null && obs.cgAgeDays < T.r1MaxAgeDays && obs.rpcAgeFloorDays !== null && obs.rpcAgeFloorDays < T.r1MaxAgeDays,
      ["cg_age_days", "rpc_age_floor_days"]),
    c("R1.3", "≥5 different people paid in 24 h, ≥80% for the first time",
      m.distinctOwners24.length >= T.r1MinDistinctOwners24h && m.firstTimeRatio24 >= T.r1MinFirstTimeRatio,
      ["distinct_owners_24h", "first_time_owners_24h"]),
    c("R1.4", "Each payment swept ≥90%, median under 30 min",
      m.allSwept90_24 && m.sweepMedianSecs24 !== null && m.sweepMedianSecs24 < T.r1MaxSweepMedianSecs,
      ["swept_90_all_24h", "sweep_median_secs_24h"]),
    c("R1.5", "Balance under $20", obs.balanceUsd !== null && obs.balanceUsd < T.r1MaxBalanceUsd, ["balance_usd"]),
    c("R1.6", "Sweeps to ≤2 addresses, none exchange-sized",
      targets.length > 0 && targets.length <= T.r1MaxSweepTargets && noneExchange, ["sweep_targets_24h", ...hubIds]),
    c("R1.7", "Sweep destination itself forwards funds or is fed by fresh addresses", aggregating, hubIds),
  ];
}

export function classify(obs: Observation, m: ComputedMetrics, r1Core: boolean, warning: Warning): Hypothesis {
  const has = (id: string) => warning.signs.some((s) => s.id === id);
  const seen = r1Core ? null
    : warning.level !== "strong" ? null
    : has("robbed") ? "H9_takes_everything" as const
    : has("imitates") || has("dust") ? "H10_imitator" as const
    : has("never_back") || has("crowd") ? "H11_collects_from_strangers" as const
    : "H12_no_ordinary_life" as const;
  if (seen) return seen;
  if (obs.contact && obs.contact.alive && !obs.contact.linked && obs.transfers.length === 0) return "H8_not_this_contact";
  // no transfers seen only means "no history" when the data was complete; otherwise we simply do not know
  const got = obs.completeness;
  const complete = got.allCallsOk && got.paginationComplete && !got.budgetExceeded && !got.canaryMissingInCg;
  if (obs.transfers.length === 0) return complete ? "H4_fresh_quiet" : "unknown";
  if (r1Core) return "H6_aggregating_mule";
  if (m.h7) return "H7_old_address_new_rhythm";
  if (obs.life && isLargeService(obs.life, obs.balanceUsd)) return "H13_large_service";
  if (obs.life && isExchangeDeposit(obs.life)) return "H3_exchange_deposit";
  const exch = obs.hubs.some((h) => isExchangeSized(h) === true);
  if (exch && m.sweepMedianSecs24 !== null && m.sweepMedianSecs24 < T.r1MaxSweepMedianSecs) return "H3_exchange_deposit";
  if (m.distinctOwners24.length >= 3 && m.sweepMedianSecs24 !== null && m.sweepMedianSecs24 < T.r1MaxSweepMedianSecs) return "H5_flow_through_mule";
  if (warning.level === "caution") return "H12_no_ordinary_life";
  if (m.returningPayers.length >= 1 && m.distinctOwners24.length + m.returningPayers.length >= 3 && (obs.balanceUsd ?? 0) >= T.ordinaryMinBalanceUsd)
    return "H2_shop_or_freelancer";
  if ((m.historyDays ?? 0) >= 30 && (!obs.life || isOrdinaryLife(obs, warning))) return "H1_person_with_history";
  return "unknown";
}

/** Run all gates and produce the decision. */
export function evaluate(obs: Observation): GateResult {
  const m = computeMetrics(obs);
  const d = gateD(obs);
  const dPass = d.every((x) => x.pass);
  const warning = weigh(obs);
  const s = gateS(obs, m, dPass, warning);
  const sPass = s.every((x) => x.pass);
  const r1 = gateR1(obs, m, dPass);
  const r1Core = r1.every((x) => x.pass);
  const secondInARow =
    r1Core && obs.previousR1PassTs !== null && obs.now - obs.previousR1PassTs >= T.r1MinSecsBetweenEvals;
  const r1Cond8 = c("R1.8", "Rules 1–7 held in two evaluations ≥10 min apart", secondInARow);
  const hypothesis = classify(obs, m, r1Core, warning);

  const shortened = obs.releaseTs < obs.maxTs;
  let decision: GateResult["decision"] = "max";
  let targetTs: number | null = null;

  const halfTs = Math.max(obs.createdTs + Math.floor((obs.maxTs - obs.createdTs) / 2), obs.floorTs);
  const halfPass =
    dPass && !obs.isSelf && s[2]!.pass && s[4]!.pass && s[5]!.pass &&
    (m.historyDays ?? 0) >= T.halfMinHistoryDays && (obs.balanceUsd ?? 0) >= T.ordinaryMinBalanceUsd &&
    // a warning never returns money by itself, but nobody who earned one gets the money sooner
    warning.level === "none" && (!obs.life || isOrdinaryLife(obs, warning)) &&
    hypothesis === "H2_shop_or_freelancer";

  if (obs.isSelf) {
    decision = shortened ? "extend_max" : "max";
  } else if (!dPass) {
    decision = shortened ? "extend_max" : "max";
  } else if (r1Core) {
    decision = secondInARow ? "refund" : "refund_pending";
    if (!secondInARow && shortened) decision = "extend_max";
  } else if (sPass) {
    decision = obs.floorTs < obs.releaseTs ? "shorten_floor" : "max";
    targetTs = obs.floorTs;
    if (obs.floorTs >= obs.releaseTs) decision = "max";
  } else if (halfPass && halfTs < obs.releaseTs) {
    decision = "half";
    targetTs = halfTs;
  } else {
    decision = shortened ? "extend_max" : "max";
  }
  if (decision === "extend_max") targetTs = obs.maxTs;

  return {
    decision,
    targetTs,
    hypothesis,
    d: { pass: dPass, conditions: d },
    s: { pass: sPass, conditions: s },
    r1: { pass: r1Core && secondInARow, passesInARow: r1Core ? (secondInARow ? 2 : 1) : 0, conditions: [...r1, r1Cond8] },
    warning,
    metrics: m.list,
  };
}
