// Is the tower really working? Each loop reports its result here; /health answers from it, and an external
// monitor gets a ping only while everything works. Kept in the database: a hosted worker restarts often.

import { kv, now } from "./db.js";
import { DATA_LABEL } from "./env.js";

export type Part = "chain" | "crank" | "data" | "model";
interface Mark { ok: number | null; bad: number | null; n: number; why: string | null }

/** A loop runs every minute (or more often); this long without a success means it is broken, not unlucky. */
export const SILENT_SECS = 5 * 60;
const CG_FAILS = 3, CG_MEMORY_SECS = 24 * 3600;

function read(part: Part): Mark {
  try { return JSON.parse(kv.get(`health:${part}`) ?? "") as Mark; } catch { return { ok: null, bad: null, n: 0, why: null }; }
}

/** /health is public and an RPC address can hold a private key, so no address leaves with an error message. */
const withoutUrls = (s: string) => s.replace(/\b(?:https?|wss?):\/\/[^\s"')]+/gi, "<address>");

/** `why` = null when the part just worked. */
export function mark(part: Part, why: string | null, t = now()): void {
  const m = read(part);
  const next: Mark = why === null ? { ok: t, bad: m.bad, n: 0, why: null } : { ok: m.ok, bad: t, n: m.n + 1, why: withoutUrls(why).slice(0, 160) };
  kv.set(`health:${part}`, JSON.stringify(next));
}

/** When this database first had a worker; "never succeeded" is counted from here. */
function since(t: number): number {
  const s = kv.get("health:since");
  if (s) return Number(s);
  kv.set("health:since", String(t));
  return t;
}

/** `notes`: worth knowing, but every transfer is still judged by the same rules, so it raises no alarm */
export interface Health { ok: boolean; problems: string[]; notes: string[]; lastChainCheck: number | null; lastCrank: number | null }

export function health(t = now()): Health {
  const start = since(t);
  const chain = read("chain"), crank = read("crank"), cg = read("data"), model = read("model");
  const problems: string[] = [], notes: string[] = [];
  for (const [name, m] of [["reading transfers from Solana", chain], ["delivering due transfers", crank]] as const) {
    const quiet = t - (m.ok ?? start);
    if (quiet > SILENT_SECS) problems.push(`${name}: no success for ${Math.round(quiet / 60)} min${m.why ? ` (${m.why})` : ""}`);
  }
  if (cg.n >= CG_FAILS && cg.bad !== null && t - cg.bad < CG_MEMORY_SECS) problems.push(`${DATA_LABEL}: incomplete data in the last ${cg.n} checks`);
  if (model.n >= CG_FAILS && model.bad !== null && t - model.bad < CG_MEMORY_SECS) notes.push(`the language model did not answer in the last ${model.n} checks; the fixed plan ran alone${model.why ? ` (${model.why})` : ""}`);
  return { ok: problems.length === 0, problems, notes, lastChainCheck: chain.ok, lastCrank: crank.ok };
}

/**
 * Ping an external monitor (e.g. a healthchecks.io check). It raises the alarm when the pings stop, which also
 * works when this whole worker is down. Returns whether a ping went out.
 */
export async function heartbeat(url: string): Promise<boolean> {
  if (!url || !health().ok) return false;
  try { return (await fetch(url, { signal: AbortSignal.timeout(5000) })).ok; } catch { return false; }
}
