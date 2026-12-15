// Runtime helpers that let the same worker code run on a long-lived Node process and on Cloudflare
// Durable Objects, where one invocation may make only 50 outgoing requests (Workers Free plan).
//
// Every outgoing fetch made inside an "invocation" is counted. Two modes:
//  - counted:   plain counting; going over the limit throws (API requests, the crank).
//  - journaled: for one agent investigation. Each response is stored in a journal. When the invocation is
//               about to exceed its budget, the run is suspended (the pending fetch never resolves, the
//               caller abandons the invocation) and an alarm starts a new invocation that REPLAYS the run
//               from the start: calls already in the journal are answered from it without a request, and
//               new calls go live. Clocks are frozen per run so the replay is deterministic.
// Outside an invocation (the Node process) fetch is untouched.

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";

export interface JEntry { key: string; status: number; ct: string; body: string; err: string; t: number; ms: number }
export interface JournalStore {
  /** all entries of a run, oldest first */
  load(run: string): JEntry[];
  append(run: string, seq: number, e: JEntry): void;
}

interface Inv {
  limit: number;
  count: number;
  run: string | null;
  t0: number;
  store: JournalStore | null;
  queue: Map<string, JEntry[]>;
  seq: number;
  yielded: boolean;
  onYield: (() => void) | null;
  lastT: number | null;
  lastMs: number | null;
  lastReplayed: boolean;
}

const als = new AsyncLocalStorage<Inv>();
const sec = () => Math.floor(Date.now() / 1000);
const mk = (limit: number): Inv => ({ limit, count: 0, run: null, t0: sec(), store: null, queue: new Map(), seq: 0, yielded: false, onYield: null, lastT: null, lastMs: null, lastReplayed: false });

/** Count (and cap) the outgoing requests made by `fn`. */
export function runCounted<T>(limit: number, fn: () => Promise<T>): Promise<T> {
  return als.run(mk(limit), fn);
}

/** Requests this invocation may still make (Infinity outside an invocation). */
export function remaining(): number {
  const i = als.getStore();
  return i ? i.limit - i.count : Infinity;
}

/** Wall clock in seconds; frozen to the start of the run inside a journaled run so replays agree. */
export function runNow(): number {
  const i = als.getStore();
  return i?.run ? i.t0 : sec();
}
/** Time and duration of the last outgoing request (the original ones when it was replayed). */
export const fetchT = (): number => als.getStore()?.lastT ?? sec();
export const fetchMs = (fallback: number): number => als.getStore()?.lastMs ?? fallback;

/** setTimeout that is skipped while a run is replaying journaled answers. */
export function pause(ms: number): Promise<void> {
  if (als.getStore()?.lastReplayed) return Promise.resolve();
  return new Promise((r) => setTimeout(r, ms));
}

export type JournaledResult<T> = { done: true; value: T } | { done: false };

/**
 * Run one pass of a resumable job. Returns {done:false} when the request budget ran out (call again later,
 * the journal makes the next pass continue where this one stopped). Rejects with the job's own error.
 */
export async function runJournaled<T>(o: { run: string; t0: number; store: JournalStore; limit: number }, fn: () => Promise<T>): Promise<JournaledResult<T>> {
  const inv = mk(o.limit);
  inv.run = o.run; inv.t0 = o.t0; inv.store = o.store;
  const entries = o.store.load(o.run);
  inv.seq = entries.length;
  for (const e of entries) { const q = inv.queue.get(e.key) ?? []; q.push(e); inv.queue.set(e.key, q); }
  let suspend!: () => void;
  const suspended = new Promise<"suspended">((r) => { suspend = () => r("suspended"); });
  inv.onYield = suspend;
  const main = als.run(inv, fn).then((value) => ({ value }), (error) => ({ error }));
  const first = await Promise.race([main, suspended]);
  if (first === "suspended") return { done: false };
  if ("error" in first) throw first.error;
  return { done: true, value: first.value };
}

// ------------------------------------------------------------------ fetch wrapper

function normalise(method: string, url: string, body: string | undefined): { key: string; id: unknown } {
  let text = body ?? "", id: unknown;
  if (body) {
    try {
      const j = JSON.parse(body);
      if (j && typeof j === "object" && !Array.isArray(j) && "id" in j) { id = j.id; const { id: _drop, ...rest } = j; text = JSON.stringify(rest); }
    } catch { /* not JSON: use as is */ }
  }
  return { key: createHash("sha256").update(`${method}\n${url}\n${text}`).digest("hex"), id };
}

function replayBody(body: string, id: unknown): string {
  if (id === undefined || !body.startsWith("{")) return body;
  try { const j = JSON.parse(body); if (j && typeof j === "object" && "id" in j) { j.id = id; return JSON.stringify(j); } } catch { /* keep */ }
  return body;
}

const MAX_JOURNAL_BODY = 1_800_000;
type FetchFn = typeof fetch;

async function tracked(real: FetchFn, input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]): Promise<Response> {
  const inv = als.getStore();
  if (!inv) return real(input, init);
  if (inv.yielded) return new Promise<Response>(() => {});

  const isReq = typeof input === "object" && input !== null && "url" in input;
  const url = isReq ? (input as Request).url : String(input);
  const method = String(init?.method ?? (isReq ? (input as Request).method : "GET")).toUpperCase();
  const bodyText = typeof init?.body === "string" ? init.body : undefined;
  const journalable = !!inv.store && (init?.body == null || bodyText !== undefined) && !(isReq && (input as Request).body);
  const { key, id } = journalable ? normalise(method, url, bodyText) : { key: "", id: undefined };

  if (journalable) {
    const hit = inv.queue.get(key)?.shift();
    if (hit) {
      inv.lastReplayed = true; inv.lastT = hit.t; inv.lastMs = hit.ms;
      if (hit.err) throw new TypeError(hit.err);
      return new Response(replayBody(hit.body, id), { status: hit.status, headers: { "content-type": hit.ct } });
    }
  }
  if (inv.count >= inv.limit) {
    if (inv.store) { inv.yielded = true; inv.onYield?.(); return new Promise<Response>(() => {}); }
    throw new Error(`outgoing request budget exhausted (${inv.limit} per invocation)`);
  }
  inv.count++;
  inv.lastReplayed = false;
  const t = sec(), t0 = Date.now();
  if (!journalable) {
    try { return await real(input, init); } finally { inv.lastT = t; inv.lastMs = Date.now() - t0; }
  }
  let res: Response, text: string;
  try {
    res = await real(input, init);
    text = await res.text();
  } catch (e) {
    inv.lastT = t; inv.lastMs = Date.now() - t0;
    inv.store!.append(inv.run!, inv.seq++, { key, status: 0, ct: "", body: "", err: String((e as Error)?.message ?? e).slice(0, 200), t, ms: inv.lastMs });
    throw e;
  }
  inv.lastT = t; inv.lastMs = Date.now() - t0;
  const ct = res.headers.get("content-type") ?? "application/json";
  if (text.length <= MAX_JOURNAL_BODY) inv.store!.append(inv.run!, inv.seq++, { key, status: res.status, ct, body: text, err: "", t, ms: inv.lastMs });
  return new Response(text, { status: res.status, headers: { "content-type": ct } });
}

/** Route every global fetch through the invocation counter / journal. Idempotent. */
export function installFetch(): void {
  const g = globalThis as unknown as { fetch: FetchFn; __airlockFetch?: boolean };
  if (g.__airlockFetch) return;
  const real = g.fetch.bind(globalThis) as FetchFn;
  g.fetch = ((input: Parameters<FetchFn>[0], init?: Parameters<FetchFn>[1]) => tracked(real, input, init)) as FetchFn;
  g.__airlockFetch = true;
}
