// What the agent knows about an address before any money moves: the same fixed plan and the same rules as for a real
// transfer. Nothing is signed, and nothing about the request is stored.

import { buildCard, DAY, evaluate, type Decision, type ExplanationCard, type GateResult, type WarningLevel } from "@airlock/shared";
import { now } from "./db.js";
import { investigate, type InvestigationResult, type SourcesApi } from "./investigator.js";

export interface CheckRequest { recipient: string; kind: 0 | 1; contact: string | null }
/** `complete`: false = some data could not be read, so the answer says nothing about the recipient */
export interface CheckResult { decision: Decision; complete: boolean; /** holds even when `complete` is false: what was seen was seen */ warning: WarningLevel; card: ExplanationCard }

/** Judge an address as the recipient of a payment sent now: at least 10 minutes, at most a day. */
export async function assess(o: CheckRequest, sources?: SourcesApi, t = now()): Promise<{ g: GateResult; calls: InvestigationResult["calls"] }> {
  const inv = await investigate(
    { pending: `check:${o.recipient}`, recipient: o.recipient, isSelf: false, kind: o.kind, createdTs: t, floorTs: t + 600, maxTs: t + DAY, releaseTs: t + DAY, contact: o.contact, previousR1PassTs: null },
    { mode: "full", llm: false, sources, now: t },
  );
  return { g: evaluate(inv.obs), calls: inv.calls };
}

const KEEP_SECS = 600, KEEP_MAX = 300;
const recent = new Map<string, { at: number; result: Promise<CheckResult> }>();
const keyOf = (o: CheckRequest) => `${o.recipient}:${o.kind}:${o.contact ?? ""}`;
const fresh = (o: CheckRequest) => { const hit = recent.get(keyOf(o)); return hit && now() - hit.at < KEEP_SECS ? hit.result : null; };

/** A repeated question costs no new requests, so it needs no quota. */
export const isChecked = (o: CheckRequest) => fresh(o) !== null;

export function checkRecipient(o: CheckRequest, sources?: SourcesApi, t?: number): Promise<CheckResult> {
  const known = fresh(o);
  if (known) return known;
  const key = keyOf(o);
  const result = assess(o, sources, t).then(({ g, calls }) => ({ decision: g.decision, complete: g.d.pass, warning: g.warning.level, card: buildCard(g, calls) }));
  recent.delete(key);
  recent.set(key, { at: now(), result });
  if (recent.size > KEEP_MAX) recent.delete(recent.keys().next().value!);
  // a failed or incomplete look must not stand for ten minutes
  const forget = () => { if (recent.get(key)?.result === result) recent.delete(key); };
  result.then((r) => { if (!r.complete) forget(); }, forget);
  return result;
}
