// Deterministic explanation card. Numbers come only from metrics; the LLM may rephrase the
// headline/advice, but `validateLlmText` rejects any digit that is not a metric value.

import { DECISION_COPY, HYPOTHESIS_COPY } from "./copy.js";
import type { CallLog, Condition, ExplanationCard, GateResult, Metric } from "./types.js";

const fmtMins = (secs: number | null) =>
  secs === null ? "n/a" : secs < 90 ? `${Math.round(secs)} s` : secs < 5400 ? `${Math.round(secs / 60)} min` : `${Math.round(secs / 3600)} h`;

function metric(ms: Metric[], id: string) {
  return ms.find((m) => m.id === id);
}

function line(cond: Condition, ms: Metric[], detail: string) {
  const txHashes = [...new Set(cond.metricIds.flatMap((id) => metric(ms, id)?.txHashes ?? []))].slice(0, 12);
  return { pass: cond.pass, text: detail ? `${cond.label} — ${detail}` : cond.label, txHashes };
}

export function buildCard(g: GateResult, calls: CallLog[], label?: string | null): ExplanationCard {
  const ms = g.metrics;
  const v = (id: string) => metric(ms, id)?.value;
  const details: Record<string, string> = {
    S2: `history ${v("cg_age_days") ?? "n/a"} d · RPC ≥ ${v("rpc_age_floor_days") ?? "n/a"} d`,
    S3: `${v("returning_payers")} returning payers · ${v("active_days")} active days · balance $${v("balance_usd") ?? "n/a"}`,
    S4: `${v("new_senders_7d")} first-time senders in 7 d · median sweep ${fmtMins(v("sweep_median_secs_7d") as number | null)}`,
    "R1.2": `history ${v("cg_age_days") ?? "n/a"} d · RPC ≥ ${v("rpc_age_floor_days") ?? "n/a"} d`,
    "R1.3": `${v("distinct_owners_24h")} payers, ${v("first_time_owners_24h")} first-time`,
    "R1.4": `median ${fmtMins(v("sweep_median_secs_24h") as number | null)}`,
    "R1.5": `$${v("balance_usd") ?? "n/a"}`,
    "R1.6": `${v("sweep_targets_24h")} destination(s)`,
  };

  const useR1 = g.decision === "refund" || g.decision === "refund_pending";
  const useS = g.decision === "shorten_floor" || g.decision === "half";
  const against = g.warning.level === "none" ? [] : [...g.warning.signs].sort((a, b) => b.points - a.points);
  const conds = !g.d.pass ? g.d.conditions : useR1 ? g.r1.conditions : useS ? g.s.conditions : [...g.s.conditions.filter((c) => !c.pass).slice(0, 3), ...g.d.conditions.filter((c) => !c.pass)];

  const rules = (conds.length ? conds : g.s.conditions).map((c) => line(c, ms, details[c.id] ?? ""));
  // what the warning rests on comes first, together with what speaks for the address
  const lines = [...against.map((s) => ({ pass: s.points < 0, text: `${s.label} — ${s.detail}`, txHashes: s.txHashes })), ...rules];
  const passCount = conds.filter((c) => c.pass).length;
  const rule = useR1 ? `R1 ${passCount}/${conds.length}` : useS ? `S ${passCount}/${conds.length}` : g.d.pass ? "default: max" : "D: incomplete data";

  const advice =
    g.decision === "refund" ? "Call the person by voice before sending again."
      : g.decision === "refund_pending" ? "Strong warning signs. You can turn this send back now — one tap."
      : g.warning.level === "strong" ? "This address behaves like the ones used in scams. Don't let it through unless you know the owner and have checked the address with them by voice."
      : g.warning.level === "caution" ? "Nothing here shows an ordinary person. Check the address with the owner by voice before you let the money go."
      : g.decision === "extend_max" ? "Data is incomplete, so the tower holds for the full flight. Nothing is lost."
      : g.decision === "max" ? "No evidence to shorten. If you didn't expect this recipient, call them by voice."
      : "Ordinary history. Landing early.";

  const endpoints = [...new Set(calls.filter((c) => c.source !== "rpc").map((c) => c.tool))];
  const count = (s: CallLog["source"]) => calls.filter((c) => c.source === s).length;
  return {
    headline: `${DECISION_COPY[g.decision].en} · ${HYPOTHESIS_COPY[g.hypothesis].en}${label ? ` · “${label}”` : ""} · ${rule}`,
    lines,
    advice,
    sources: {
      coingeckoCalls: count("coingecko"), heliusCalls: count("helius"), rpcCalls: count("rpc"),
      endpoints,
    },
  };
}

/** Reject LLM text that contains a number not present among metric values / allowed numbers. */
export function validateLlmText(text: string, metrics: Metric[], extraAllowed: number[] = []): boolean {
  const allowed = new Set<string>();
  const add = (n: number) => { allowed.add(String(n)); allowed.add(String(Math.round(n))); };
  for (const m of metrics) if (typeof m.value === "number") add(m.value);
  for (const n of extraAllowed) add(n);
  // minutes/hours renderings of second-valued metrics
  for (const m of metrics) if (typeof m.value === "number" && m.id.includes("secs")) { add(Math.round(m.value / 60)); add(Math.round(m.value / 3600)); }
  const nums = text.match(/\d+(?:[.,]\d+)?/g) ?? [];
  return nums.every((n) => allowed.has(n.replace(",", ".")));
}
