// Decision pipeline: investigate → evaluate (deterministic gates) → card → evidence JSON (canonical, sha256)
// → store + file → on-chain shorten / extend / refund with the evidence hash, plus a Memo in the same tx.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PublicKey, type TransactionInstruction } from "@solana/web3.js";
import {
  ata, buildCard, evaluate, evidenceHash, fromHex, isNativeMint, ixCreateAtaIdempotent, ixMemo, ixRefund, ixWindow, mainnetMintOf, memoText, validateLlmText, DECISION_COPY, HYPOTHESIS_COPY, T,
  type CallLog, type Decision, type Evidence, type FlightDto, type GateResult, type Observation, type PendingAccount,
} from "@airlock/shared";
import { evidenceStore, flights, kv, now, radio } from "./db.js";
import { runNow } from "./runtime.js";
import { AGENT, CLUSTER, COINGECKO_API_KEY, DATA_SOURCE, EVIDENCE_DIR, PROGRAM_ID } from "./env.js";
import { mark } from "./health.js";
import { resolveLlm } from "./llm.js";
import { notifyBot } from "./notify.js";
import { chainNow, explainTxError, fetchPending, fetchVaultAgent, isForeignVault, sendTx } from "./chain.js";
import { investigate, llmHeadline, PROMPT_VERSION, type CachedObs, type InvestigateOpts, type Subject } from "./investigator.js";

export const WORKER_VERSION = "0.1.0";

export type ChainAction =
  | { kind: "none"; reason: string }
  | { kind: "memo"; reason: string }
  | { kind: "shorten"; newTs: number }
  | { kind: "extend"; newTs: number }
  | { kind: "refund" };

/**
 * Map a gate decision to what may be signed on-chain. Pure; enforces the hard safety rules again
 * (never refund a business payment or a withdrawal to yourself; never refund with incomplete data).
 */
export function planAction(f: Pick<FlightDto, "isSelf" | "kind" | "releaseTs" | "floorTs" | "maxTs">, g: Pick<GateResult, "decision" | "targetTs" | "d">, chainTs: number, decisionChanged: boolean): ChainAction {
  if (chainTs >= f.releaseTs) return { kind: "none", reason: "window already closed" };
  const d: Decision = g.decision;
  if (d === "refund") {
    if (f.kind !== 0) return { kind: "none", reason: "never auto-refund a business payment" };
    if (f.isSelf) return { kind: "none", reason: "never auto-refund a withdrawal to yourself" };
    if (!g.d.pass) return { kind: "none", reason: "incomplete data never refunds" };
    return { kind: "refund" };
  }
  if ((d === "shorten_floor" || d === "half") && g.targetTs !== null) {
    if (f.isSelf || !g.d.pass) return { kind: "none", reason: "cannot shorten" };
    const newTs = Math.max(g.targetTs, f.floorTs);
    if (newTs >= f.releaseTs) return decisionChanged ? { kind: "memo", reason: "already at or below target" } : { kind: "none", reason: "already at or below target" };
    return { kind: "shorten", newTs };
  }
  // max / extend_max / refund_pending: hold to the maximum
  if (f.releaseTs < f.maxTs) return { kind: "extend", newTs: f.maxTs };
  return decisionChanged ? { kind: "memo", reason: "holding at maximum" } : { kind: "none", reason: "holding at maximum (unchanged)" };
}

export function ruleOf(g: GateResult): Evidence["rule"] {
  switch (g.decision) {
    case "refund": case "refund_pending": return "R1";
    case "shorten_floor": return "S";
    case "half": return "HALF";
    default: return g.d.pass ? "MAX" : "D";
  }
}

export function buildEvidence(pending: string, g: GateResult, calls: CallLog[], ownerMap: Record<string, string>, card: Evidence["card"], createdAt: number, model: string) {
  const ev: Evidence & { versions: Record<string, string>; observation_summary: Record<string, unknown> } = {
    pending,
    decision: g.decision,
    rule: ruleOf(g),
    gates: { ...g.d, s: g.s, r1: g.r1 },
    metrics: g.metrics,
    calls,
    owner_map: ownerMap,
    hypothesis: g.hypothesis,
    warning: g.warning,
    card,
    model,
    prompt_version: PROMPT_VERSION,
    created_at: createdAt,
    versions: { worker: WORKER_VERSION, gates: "gates-v2", prompt: PROMPT_VERSION },
    observation_summary: {},
  };
  return ev;
}

// plain meaning of each decision, so the headline cannot say "on hold" for a payment that goes through early
const DECISION_MEANING: Record<GateResult["decision"], string> = {
  shorten_floor: "the payment is not held any longer than the shortest wait; it arrives early",
  half: "the wait is cut to about half; it arrives sooner than the maximum",
  max: "the payment waits the full protection time; the sender can still cancel it",
  extend_max: "data was incomplete, so the payment waits the full protection time; the sender can still cancel it",
  refund_pending: "the recipient looks suspicious; a second check is needed before anything is returned",
  refund: "the money went back to the sender",
};

function headlinePrompt(f: FlightDto, g: GateResult) {
  const fmt = (v: unknown) => (typeof v === "number" ? String(v) : JSON.stringify(v));
  const metrics = g.metrics.filter((m) => !m.id.startsWith("hub:")).map((m) => `${m.id} = ${fmt(m.value)}`).join("\n");
  const conds = [...g.d.conditions, ...g.s.conditions, ...g.r1.conditions].map((c) => `${c.pass ? "PASS" : "FAIL"} ${c.id}: ${c.label}`).join("\n");
  return `Decision (final, made by code): ${DECISION_COPY[g.decision].en}\nWhat it means for the sender: ${DECISION_MEANING[g.decision]}\nMost likely pattern: ${HYPOTHESIS_COPY[g.hypothesis].en}\nPayment to: ${f.kind === 0 ? "a person" : "a business"}\nConditions:\n${conds}\nFacts:\n${metrics}`;
}

export function loadCache(pending: string): CachedObs | null {
  const raw = kv.get(`obs:${pending}`);
  if (!raw) return null;
  try { return JSON.parse(raw) as CachedObs; } catch { return null; }
}

// ------------------------------------------------------------------------------------------- queue

const running = new Set<string>();
const queued = new Map<string, "full" | "recheck">();
let chain: Promise<void> = Promise.resolve();

/** Where investigations are run: in this process (default) or by another driver (Cloudflare Durable Object alarms). */
export const scheduler: { enqueue?: (pending: string, mode: "full" | "recheck") => boolean; isBusy?: (pending: string) => boolean } = {};

/** Serialise investigations (one at a time keeps the CoinGecko rate predictable). */
export function enqueue(pending: string, mode: "full" | "recheck" = "full"): boolean {
  if (scheduler.enqueue) return scheduler.enqueue(pending, mode);
  if (running.has(pending) || queued.has(pending)) return false;
  queued.set(pending, mode);
  chain = chain.then(async () => {
    const m = queued.get(pending) ?? mode;
    queued.delete(pending);
    running.add(pending);
    try { await runDecision(pending, m); } catch (e) {
      radio.push({ pending, ts: now(), kind: "error", text: `Investigation failed: ${String((e as Error)?.message ?? e).slice(0, 200)}` });
    } finally { running.delete(pending); }
  });
  return true;
}
export const isBusy = (pending: string) => (scheduler.isBusy ? scheduler.isBusy(pending) : running.has(pending) || queued.has(pending));
export const idle = () => chain;

// ------------------------------------------------------------------------------------------- one decision

export interface DecisionOutcome { decision: Decision; evidenceHash: string; action: ChainAction; tx: string | null; obs: Observation }

/** Resumable runs (Cloudflare): lines already sent before an earlier pass was suspended are not sent twice. */
export interface RunProgress { radioSeen: number; onRadio(n: number): void }

export async function runDecision(pending: string, mode: "full" | "recheck", progress?: RunProgress): Promise<DecisionOutcome | null> {
  // refresh from chain first (the window may have changed or the flight may be gone)
  const acc = await fetchPending(pending);
  const row = flights.raw(pending);
  if (!acc || !row) {
    radio.push({ pending, ts: now(), kind: "error", text: "Transfer is no longer on the way — nothing to evaluate." });
    return null;
  }
  if (await isForeignVault(row.vault)) {
    radio.push({ pending, ts: now(), kind: "error", text: "This Airlock account uses another agent — not evaluated here." });
    return null;
  }
  if (acc.releaseTs !== row.release_ts) flights.setRelease(pending, acc.releaseTs);
  const f = flights.get(pending)!;
  // the recipient's own address says nothing about who they are, so it is no known contact
  const contact = row.contact && row.contact !== f.recipient ? (row.contact as string) : null;
  const subj: Subject = {
    pending, recipient: f.recipient, isSelf: f.isSelf, kind: f.kind, createdTs: f.createdTs, floorTs: f.floorTs, maxTs: f.maxTs, releaseTs: acc.releaseTs,
    contact, previousR1PassTs: (row.r1_pass_ts as number | null) ?? null,
    mint: mainnetMintOf(CLUSTER, f.mint),
  };
  let lineNo = 0;
  const push = (kind: "call" | "thought" | "decision" | "tx" | "error", text: string, meta?: Record<string, unknown>) => {
    lineNo++;
    if (progress && lineNo <= progress.radioSeen) return;
    radio.push({ pending, ts: now(), kind, text, meta });
    progress?.onRadio(lineNo);
  };
  let cache = mode === "recheck" ? loadCache(pending) : null;
  // a short re-check never looks at the contact: one that was added later needs a full investigation
  if (contact && cache?.contact?.known !== contact) cache = null;
  const llmCfg = resolveLlm(f.owner);
  const opts: InvestigateOpts = { mode, cache, radio: push, llmCfg, now: runNow() };
  const inv = await investigate(subj, opts);

  const g = evaluate(inv.obs);
  const card = buildCard(g, inv.calls, f.label);
  // LLM may phrase the headline; any number not among metric values ⇒ retry once, then keep the template
  // a warning keeps its fixed wording: the model must not be able to soften it
  let llmHeadlineUsed = false;
  for (let attempt = 0; attempt < 2 && llmCfg && inv.llmUsed && g.warning.level === "none"; attempt++) {
    const h = await llmHeadline(headlinePrompt(f, g), llmCfg);
    if (h && validateLlmText(h, g.metrics)) { card.headline = `${h} · ${card.headline.split(" · ").pop()}`; llmHeadlineUsed = true; break; }
  }
  const createdAt = runNow();
  // record what actually ran: a configured model that errored is not "used"
  const model = !llmCfg ? "none (fixed plan)"
    : inv.llmUsed ? `${llmCfg.model} via OpenRouter (${llmCfg.source} key)${llmHeadlineUsed ? "" : ", template headline"}`
    : `none (fixed plan; ${llmCfg.model} via OpenRouter did not answer)`;
  const ev = buildEvidence(pending, g, inv.calls, inv.ownerMap, card, createdAt, model);
  ev.observation_summary = {
    recipient: inv.obs.recipient, transfers: inv.obs.transfers.length, completeness: inv.obs.completeness, cg_history_start: inv.obs.cgHistoryStart,
    tools_run: inv.toolsRun, llm_used: inv.llmUsed, llm_note: inv.llmNote, mode,
  };
  const { json, hash, hex } = evidenceHash(ev);
  evidenceStore.put(hex, pending, json);
  if (EVIDENCE_DIR) { // empty = no files (hosted: the evidence is served from the database)
    try { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(join(EVIDENCE_DIR, `${hex}.json`), json); } catch (e) {
      push("error", `Could not write evidence file: ${String((e as Error).message).slice(0, 120)}`);
    }
  }

  const r1Core = g.r1.passesInARow > 0;
  const r1PassTs = r1Core ? (subj.previousR1PassTs ?? inv.obs.now) : null;
  // "changed" also when the previous decision never made it on-chain (e.g. fee payer had no SOL)
  const decisionChanged = row.decision !== g.decision || !kv.get(`anchored:${pending}`);
  push("decision", `${card.headline} — evidence ${hex.slice(0, 8)}…`, { decision: g.decision, hypothesis: g.hypothesis, warning: g.warning.level, evidenceHash: hex, rule: ev.rule });

  // ---------------- on-chain
  const chainTs = await chainNow();
  const action = planAction({ ...f, releaseTs: acc.releaseTs }, g, chainTs, decisionChanged);
  let tx: string | null = null;
  if (action.kind !== "none") {
    tx = await signAction(pending, f, acc, action, hash, hex, push);
  } else {
    push("thought", `No transaction: ${action.reason}.`);
  }
  // stored only now: a run that is resumed (see runtime.ts) must read the same flight state in every pass
  flights.setDecision(pending, { decision: g.decision, card, evidenceHash: hex, r1PassTs });
  if (r1PassTs !== null && g.decision !== "refund") {
    // an automatic return needs a second look ≥10 min after the first; plan it, the hourly round may come too late
    const second = r1PassTs + T.r1MinSecsBetweenEvals + 5;
    if (second < flights.get(pending)!.releaseTs) flights.planEval(pending, second);
  }
  if (DATA_SOURCE === "helius" || COINGECKO_API_KEY) mark("data", inv.obs.completeness.allCallsOk ? null : "failed calls");
  // an owner's own key that ran out is their business, not a fault of this worker
  if (llmCfg?.source === "server" && mode === "full") mark("model", inv.llmUsed ? null : inv.llmError ?? "no answer");
  kv.set(`obs:${pending}`, JSON.stringify(inv.cache));
  await notifyBot({ type: "decision", pending, owner: f.owner, recipient: f.recipient, amount: f.amount, symbol: f.symbol, decision: g.decision, hypothesis: g.hypothesis, headline: card.headline, advice: card.advice, evidenceHash: hex, tx, dataComplete: g.d.pass, warning: g.warning.level });
  return { decision: g.decision, evidenceHash: hex, action, tx, obs: inv.obs };
}

async function signAction(pending: string, f: FlightDto, acc: PendingAccount, action: ChainAction, hash: Uint8Array, hex: string, push: (k: any, t: string, m?: Record<string, unknown>) => void): Promise<string | null> {
  if (!AGENT) { push("error", "No agent key configured — decision recorded off-chain only."); return null; }
  const vaultAgent = await fetchVaultAgent(f.vault);
  if (vaultAgent !== AGENT.publicKey.toBase58()) {
    push("error", `This Airlock account's agent is ${vaultAgent ? vaultAgent.slice(0, 6) + "…" : "revoked"}, not this one — decision recorded off-chain only.`);
    return null;
  }
  const vault = new PublicKey(f.vault), pk = new PublicKey(pending), agent = AGENT.publicKey;
  const ixs: TransactionInstruction[] = [];
  let memoAction: "shorten" | "extend" | "refund";
  if (action.kind === "shorten" || action.kind === "extend") {
    ixs.push(ixWindow(PROGRAM_ID, action.kind, { agent, vault, pending: pk, newTs: action.newTs, evidenceHash: hash }));
    memoAction = action.kind;
  } else if (action.kind === "refund") {
    const owner = new PublicKey(f.owner), mint = new PublicKey(f.mint);
    // tokens go back to the owner's own token account, which may have been closed since
    if (acc.fromLane && !isNativeMint(mint)) ixs.push(ixCreateAtaIdempotent(agent, owner, mint));
    ixs.push(ixRefund(PROGRAM_ID, { signer: agent, vault, owner, pending: pk, mint, evidenceHash: hash, fromLane: acc.fromLane, rentTo: acc.rentTo }));
    memoAction = "refund";
  } else {
    // decision recorded at max without a window change: anchor the evidence hash with a Memo only
    memoAction = "extend";
  }
  ixs.push(ixMemo(memoText(pending, memoAction, hex), agent));
  try {
    const sig = await sendTx(ixs, [AGENT]);
    kv.set(`anchored:${pending}`, hex);
    if (action.kind === "shorten" || action.kind === "extend") flights.setRelease(pending, action.newTs, sig);
    else if (action.kind === "refund") flights.setStatus(pending, "returned", sig);
    else flights.setTx(pending, sig); // not the status: the transfer may have ended while we waited
    const what = action.kind === "memo" ? "Evidence anchored on-chain (Memo)" : action.kind === "refund" ? `Returned to ${acc.fromLane ? "the sender's wallet" : "Airlock"}` : `Protection time ${action.kind === "shorten" ? "shortened" : "extended"}, arrives ${new Date(((action as { newTs: number }).newTs) * 1000).toISOString().slice(11, 19)} UTC`;
    push("tx", `${what} · tx ${sig.slice(0, 8)}…`, { sig, action: action.kind, evidenceHash: hex });
    return sig;
  } catch (e) {
    push("error", `Transaction failed: ${explainTxError(e)}`);
    return null;
  }
}

export { fromHex };
