// Storage: flights, decisions, radio log, owner cache, telegram links, sampler, agent settings, run journal.
// One SQL dialect, two drivers: node:sqlite (Node process, default) and the SQL storage of a Cloudflare
// Durable Object (setDriver, see cf/). Nothing else in the worker knows which one is in use.
import type { Decision, ExplanationCard, FlightDto, FlightStatus, RadioLine } from "@airlock/shared";
import { DB_PATH } from "./env.js";

export interface Stmt { run(...a: any[]): { changes: number | bigint }; get(...a: any[]): any; all(...a: any[]): any[] }
export interface Db { exec(sql: string): void; prepare(sql: string): Stmt }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS flights (
  pending TEXT PRIMARY KEY, vault TEXT, owner TEXT, recipient TEXT, mint TEXT, amount REAL, nonce INTEGER,
  created_ts INTEGER, floor_ts INTEGER, max_ts INTEGER, release_ts INTEGER, is_self INTEGER, kind INTEGER,
  status TEXT, decision TEXT, evidence_hash TEXT, card TEXT, label TEXT, contact TEXT, last_tx TEXT,
  r1_pass_ts INTEGER, last_eval_ts INTEGER, updated_at INTEGER
);
CREATE INDEX IF NOT EXISTS flights_owner ON flights(owner);
CREATE TABLE IF NOT EXISTS radio (id INTEGER PRIMARY KEY AUTOINCREMENT, pending TEXT, ts INTEGER, kind TEXT, text TEXT, meta TEXT);
CREATE INDEX IF NOT EXISTS radio_pending ON radio(pending);
CREATE TABLE IF NOT EXISTS evidence (hash TEXT PRIMARY KEY, pending TEXT, json TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS owners (account TEXT PRIMARY KEY, owner TEXT, mapped INTEGER);
CREATE TABLE IF NOT EXISTS tg_links (owner TEXT PRIMARY KEY, chat_id TEXT, linked_at INTEGER);
CREATE TABLE IF NOT EXISTS tg_codes (code TEXT PRIMARY KEY, owner TEXT, created_at INTEGER, verified INTEGER DEFAULT 0);
CREATE INDEX IF NOT EXISTS tg_links_chat ON tg_links(chat_id);
CREATE TABLE IF NOT EXISTS tg_chats (chat_id TEXT PRIMARY KEY, lang TEXT);
CREATE TABLE IF NOT EXISTS sampler (recipient TEXT PRIMARY KEY, seen_at INTEGER, decision TEXT, hypothesis TEXT, evaluated_at INTEGER, reviewed TEXT);
CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS agent_settings (
  owner TEXT PRIMARY KEY, model TEXT, api_key_enc TEXT, key_last4 TEXT, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS lanes (
  id INTEGER PRIMARY KEY AUTOINCREMENT, address TEXT UNIQUE, owner TEXT, vault TEXT, recipient TEXT, kind INTEGER, label TEXT, created_at INTEGER
);
CREATE INDEX IF NOT EXISTS lanes_owner ON lanes(owner);
CREATE TABLE IF NOT EXISTS runs (pending TEXT PRIMARY KEY, mode TEXT, t0 INTEGER, attempts INTEGER DEFAULT 0, radio_n INTEGER DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS journal (run TEXT, seq INTEGER, key TEXT, status INTEGER, ct TEXT, body TEXT, err TEXT, t INTEGER, ms INTEGER, PRIMARY KEY (run, seq));
`;

let driver: Db | null = null;

/** Run the schema on a driver (idempotent) and add columns of older versions. */
export function initSchema(d: Db): Db {
  for (const stmt of SCHEMA.split(/;\s*\n/).map((x) => x.trim()).filter(Boolean)) d.exec(stmt);
  // Airlock started as USDC-only: rows from that time are USDC with 6 decimals.
  for (const col of ["symbol TEXT DEFAULT 'USDC'", "decimals INTEGER DEFAULT 6", "next_eval_ts INTEGER", "from_lane INTEGER DEFAULT 0"]) {
    try { d.exec(`ALTER TABLE flights ADD COLUMN ${col}`); } catch { /* already there */ }
  }
  return d;
}

/** Use another storage (Durable Object SQL). Call before anything touches the database. */
export function setDriver(d: Db) { driver = initSchema(d); }

function nodeSqlite(): Db {
  // loaded at run time so that bundles for other runtimes never see node:sqlite
  const { DatabaseSync } = (process as any).getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const d = new DatabaseSync(DB_PATH);
  d.exec("PRAGMA journal_mode = WAL");
  return initSchema(d as unknown as Db);
}

const drv = (): Db => (driver ??= nodeSqlite());
export const db: Db = { exec: (s) => drv().exec(s), prepare: (s) => drv().prepare(s) };

type Row = Record<string, any>;

export function rowToDto(r: Row): FlightDto {
  return {
    pending: r.pending, vault: r.vault, owner: r.owner, recipient: r.recipient, mint: r.mint, symbol: r.symbol ?? "USDC", decimals: r.decimals ?? 6, amount: r.amount, nonce: r.nonce,
    createdTs: r.created_ts, floorTs: r.floor_ts, maxTs: r.max_ts, releaseTs: r.release_ts, isSelf: !!r.is_self, kind: r.kind, fromLane: !!r.from_lane,
    status: r.status, decision: r.decision, evidenceHash: r.evidence_hash, card: r.card ? (JSON.parse(r.card) as ExplanationCard) : null,
    label: r.label, lastTx: r.last_tx, updatedAt: r.updated_at,
  };
}

export const flights = {
  upsert(f: Omit<FlightDto, "decision" | "evidenceHash" | "card" | "label" | "lastTx" | "updatedAt"> & { lastTx?: string | null }) {
    db.prepare(`INSERT INTO flights (pending, vault, owner, recipient, mint, symbol, decimals, amount, nonce, created_ts, floor_ts, max_ts, release_ts, is_self, kind, from_lane, status, last_tx, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(pending) DO UPDATE SET release_ts=excluded.release_ts, updated_at=excluded.updated_at`)
      .run(f.pending, f.vault, f.owner, f.recipient, f.mint, f.symbol, f.decimals, f.amount, f.nonce, f.createdTs, f.floorTs, f.maxTs, f.releaseTs, f.isSelf ? 1 : 0, f.kind, f.fromLane ? 1 : 0, f.status, f.lastTx ?? null, now());
  },
  get(pending: string): FlightDto | null {
    const r = db.prepare("SELECT * FROM flights WHERE pending = ?").get(pending) as Row | undefined;
    return r ? rowToDto(r) : null;
  },
  raw(pending: string): Row | undefined {
    return db.prepare("SELECT * FROM flights WHERE pending = ?").get(pending) as Row | undefined;
  },
  byOwner(owner: string): FlightDto[] {
    return (db.prepare("SELECT * FROM flights WHERE owner = ? ORDER BY created_ts DESC LIMIT 200").all(owner) as Row[]).map(rowToDto);
  },
  inAir(): FlightDto[] {
    return (db.prepare("SELECT * FROM flights WHERE status = 'in_air'").all() as Row[]).map(rowToDto);
  },
  setStatus(pending: string, status: FlightStatus, tx?: string) {
    db.prepare("UPDATE flights SET status = ?, last_tx = COALESCE(?, last_tx), updated_at = ? WHERE pending = ?").run(status, tx ?? null, now(), pending);
  },
  /** Remember a transaction about a flight without touching its status. */
  setTx(pending: string, tx: string) {
    db.prepare("UPDATE flights SET last_tx = ?, updated_at = ? WHERE pending = ?").run(tx, now(), pending);
  },
  /** Plan one more evaluation; an earlier plan wins. */
  planEval(pending: string, ts: number) {
    db.prepare("UPDATE flights SET next_eval_ts = MIN(COALESCE(next_eval_ts, ?), ?) WHERE pending = ?").run(ts, ts, pending);
  },
  clearPlan(pending: string) { db.prepare("UPDATE flights SET next_eval_ts = NULL WHERE pending = ?").run(pending); },
  plannedBy(ts: number): FlightDto[] {
    return (db.prepare("SELECT * FROM flights WHERE status = 'in_air' AND next_eval_ts <= ? ORDER BY next_eval_ts ASC").all(ts) as Row[]).map(rowToDto);
  },
  setRelease(pending: string, releaseTs: number, tx?: string) {
    db.prepare("UPDATE flights SET release_ts = ?, last_tx = COALESCE(?, last_tx), updated_at = ? WHERE pending = ?").run(releaseTs, tx ?? null, now(), pending);
  },
  setDecision(pending: string, d: { decision: Decision; card: ExplanationCard; evidenceHash: string | null; r1PassTs: number | null }) {
    db.prepare("UPDATE flights SET decision = ?, card = ?, evidence_hash = COALESCE(?, evidence_hash), r1_pass_ts = ?, last_eval_ts = ?, updated_at = ? WHERE pending = ?")
      .run(d.decision, JSON.stringify(d.card), d.evidenceHash, d.r1PassTs, now(), now(), pending);
  },
  setLabel(pending: string, label: string | null, contact: string | null) {
    db.prepare("UPDATE flights SET label = COALESCE(?, label), contact = COALESCE(?, contact), updated_at = ? WHERE pending = ?").run(label, contact, now(), pending);
  },
};

export interface LaneRow { id: number; address: string; owner: string; vault: string; recipient: string; kind: 0 | 1; label: string | null; createdAt: number }
const toLane = (r: Row): LaneRow => ({ id: Number(r.id), address: r.address, owner: r.owner, vault: r.vault, recipient: r.recipient, kind: r.kind === 1 ? 1 : 0, label: r.label, createdAt: r.created_at });
/** Protected addresses we watch (see lanes.ts). */
export const lanes = {
  put(l: Omit<LaneRow, "id" | "createdAt">) {
    db.prepare("INSERT INTO lanes (address, owner, vault, recipient, kind, label, created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(address) DO UPDATE SET label = excluded.label").run(l.address, l.owner, l.vault, l.recipient, l.kind, l.label, now());
  },
  get(address: string): LaneRow | null { const r = db.prepare("SELECT * FROM lanes WHERE address = ?").get(address) as Row | undefined; return r ? toLane(r) : null; },
  byOwner: (owner: string): LaneRow[] => (db.prepare("SELECT * FROM lanes WHERE owner = ? ORDER BY id DESC").all(owner) as Row[]).map(toLane),
  page: (after: number, limit: number): LaneRow[] => (db.prepare("SELECT * FROM lanes WHERE id > ? ORDER BY id ASC LIMIT ?").all(after, limit) as Row[]).map(toLane),
  count: () => Number((db.prepare("SELECT COUNT(*) AS n FROM lanes").get() as Row).n),
  labelFor: (vault: string, recipient: string, kind: number): string | null => (db.prepare("SELECT label FROM lanes WHERE vault = ? AND recipient = ? AND kind = ?").get(vault, recipient, kind) as Row | undefined)?.label ?? null,
};

type Listener = (l: RadioLine) => void;
const listeners = new Map<string, Set<Listener>>();
export const radio = {
  push(l: RadioLine) {
    db.prepare("INSERT INTO radio (pending, ts, kind, text, meta) VALUES (?,?,?,?,?)").run(l.pending, l.ts, l.kind, l.text, l.meta ? JSON.stringify(l.meta) : null);
    for (const f of listeners.get(l.pending) ?? []) f(l);
    console.log(`[radio ${l.pending.slice(0, 6)}] ${l.kind}: ${l.text}`);
  },
  list(pending: string): RadioLine[] {
    return (db.prepare("SELECT * FROM radio WHERE pending = ? ORDER BY id ASC LIMIT 500").all(pending) as Row[]).map((r) => ({
      pending: r.pending, ts: r.ts, kind: r.kind, text: r.text, meta: r.meta ? JSON.parse(r.meta) : undefined,
    }));
  },
  /** lines after a row id (SSE resume via Last-Event-ID) */
  listAfter(pending: string, afterId: number): { id: number; line: RadioLine }[] {
    return (db.prepare("SELECT * FROM radio WHERE pending = ? AND id > ? ORDER BY id ASC LIMIT 500").all(pending, afterId) as Row[]).map((r) => ({
      id: Number(r.id), line: { pending: r.pending, ts: r.ts, kind: r.kind, text: r.text, meta: r.meta ? JSON.parse(r.meta) : undefined },
    }));
  },
  subscribe(pending: string, f: Listener) {
    const s = listeners.get(pending) ?? new Set();
    s.add(f);
    listeners.set(pending, s);
    return () => s.delete(f);
  },
};

export const evidenceStore = {
  put(hash: string, pending: string, json: string) {
    db.prepare("INSERT OR IGNORE INTO evidence (hash, pending, json, created_at) VALUES (?,?,?,?)").run(hash, pending, json, now());
  },
  get(hash: string): string | null {
    return ((db.prepare("SELECT json FROM evidence WHERE hash = ?").get(hash) as Row | undefined)?.json as string) ?? null;
  },
};

export const ownerCache = {
  get(account: string): { owner: string; mapped: boolean } | null {
    const r = db.prepare("SELECT owner, mapped FROM owners WHERE account = ?").get(account) as Row | undefined;
    return r ? { owner: r.owner, mapped: !!r.mapped } : null;
  },
  put(account: string, owner: string, mapped: boolean) {
    db.prepare("INSERT OR REPLACE INTO owners (account, owner, mapped) VALUES (?,?,?)").run(account, owner, mapped ? 1 : 0);
  },
};

export type TgLang = "pl" | "en";
/** A link code is single-use and valid for 15 minutes. */
export const TG_CODE_TTL_SECS = 15 * 60;
export type ClaimResult = { ok: true; owner: string } | { ok: false; error: "unknown" | "used" | "expired" };

/** Telegram chat <-> owner links. One chat per owner (newest claim wins); a chat may watch several owners. */
export const telegram = {
  createCode(owner: string, code: string, t = now()) {
    db.prepare("DELETE FROM tg_codes WHERE created_at < ?").run(t - 24 * 3600);
    db.prepare("INSERT INTO tg_codes (code, owner, created_at) VALUES (?,?,?)").run(code, owner, t);
  },
  claim(code: string, chatId: string, lang: TgLang, t = now()): ClaimResult {
    const r = db.prepare("SELECT owner, created_at, verified FROM tg_codes WHERE code = ?").get(code) as Row | undefined;
    if (!r) return { ok: false, error: "unknown" };
    if (r.verified) return { ok: false, error: "used" };
    if (t - Number(r.created_at) > TG_CODE_TTL_SECS) return { ok: false, error: "expired" };
    // mark used first; the WHERE makes a concurrent second claim a no-op
    const upd = db.prepare("UPDATE tg_codes SET verified = 1 WHERE code = ? AND verified = 0").run(code);
    if (Number(upd.changes) !== 1) return { ok: false, error: "used" };
    db.prepare("INSERT OR REPLACE INTO tg_links (owner, chat_id, linked_at) VALUES (?,?,?)").run(r.owner, chatId, t);
    db.prepare("INSERT INTO tg_chats (chat_id, lang) VALUES (?,?) ON CONFLICT(chat_id) DO NOTHING").run(chatId, lang);
    return { ok: true, owner: r.owner as string };
  },
  chatsFor(owner: string): { chatId: string; lang: TgLang }[] {
    return (db.prepare("SELECT l.chat_id AS chat_id, c.lang AS lang FROM tg_links l LEFT JOIN tg_chats c ON c.chat_id = l.chat_id WHERE l.owner = ?").all(owner) as Row[])
      .map((r) => ({ chatId: r.chat_id as string, lang: (r.lang === "en" ? "en" : "pl") as TgLang }));
  },
  chat(chatId: string): { owners: string[]; lang: TgLang | null } {
    const owners = (db.prepare("SELECT owner FROM tg_links WHERE chat_id = ? ORDER BY linked_at ASC").all(chatId) as Row[]).map((r) => r.owner as string);
    const l = (db.prepare("SELECT lang FROM tg_chats WHERE chat_id = ?").get(chatId) as Row | undefined)?.lang;
    return { owners, lang: l === "en" || l === "pl" ? l : null };
  },
  setLang(chatId: string, lang: TgLang) {
    db.prepare("INSERT INTO tg_chats (chat_id, lang) VALUES (?,?) ON CONFLICT(chat_id) DO UPDATE SET lang = excluded.lang").run(chatId, lang);
  },
  unlink(chatId: string): number {
    return Number(db.prepare("DELETE FROM tg_links WHERE chat_id = ?").run(chatId).changes);
  },
};

export const kv = {
  get: (k: string) => ((db.prepare("SELECT v FROM kv WHERE k = ?").get(k) as Row | undefined)?.v as string | undefined) ?? null,
  set: (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO kv (k, v) VALUES (?,?)").run(k, v),
  del: (k: string) => { db.prepare("DELETE FROM kv WHERE k = ?").run(k); },
};

/**
 * Work that keeps failing is tried less and less often (next tick, 2 min, 4 min, ... up to `maxSecs`), so that
 * a few hopeless transfers cannot use up every tick. Kept in the database: a hosted worker restarts often.
 */
export const retry = {
  read(key: string): { n: number; at: number; why: string } | null {
    try { return JSON.parse(kv.get(`retry:${key}`) ?? "null"); } catch { return null; }
  },
  tries(key: string): number { return this.read(key)?.n ?? 0; },
  due(key: string, t = now()): boolean { return t >= (this.read(key)?.at ?? 0); },
  /** Returns true when the reason is new (worth telling the user once). */
  fail(key: string, why: string, maxSecs: number, t = now()): boolean {
    const prev = this.read(key), n = (prev?.n ?? 0) + 1;
    kv.set(`retry:${key}`, JSON.stringify({ n, at: t + (n === 1 ? 0 : Math.min(maxSecs, 60 * 2 ** Math.min(n - 1, 10))), why }));
    return prev?.why !== why;
  },
  clear(key: string) { if (kv.get(`retry:${key}`) !== null) kv.del(`retry:${key}`); },
};

export const now = () => Math.floor(Date.now() / 1000);

// ------------------------------------------------------------------ resumable agent runs (Durable Object driver)

export interface RunRow { pending: string; mode: "full" | "recheck"; t0: number; attempts: number; radioN: number; createdAt: number }
const toRun = (r: Row): RunRow => ({ pending: r.pending, mode: r.mode, t0: r.t0, attempts: r.attempts, radioN: r.radio_n, createdAt: r.created_at });
export const runs = {
  add(pending: string, mode: "full" | "recheck"): boolean {
    if (db.prepare("SELECT 1 AS x FROM runs WHERE pending = ?").get(pending)) return false;
    db.prepare("INSERT INTO runs (pending, mode, t0, attempts, radio_n, created_at) VALUES (?,?,?,?,?,?)").run(pending, mode, now(), 0, 0, now());
    return true;
  },
  has: (pending: string) => !!db.prepare("SELECT 1 AS x FROM runs WHERE pending = ?").get(pending),
  next(): RunRow | null { const r = db.prepare("SELECT * FROM runs ORDER BY created_at ASC, rowid ASC LIMIT 1").get() as Row | undefined; return r ? toRun(r) : null; },
  count: () => Number((db.prepare("SELECT COUNT(*) AS n FROM runs").get() as Row).n),
  bump(pending: string) { db.prepare("UPDATE runs SET attempts = attempts + 1 WHERE pending = ?").run(pending); },
  setRadio(pending: string, n: number) { db.prepare("UPDATE runs SET radio_n = ? WHERE pending = ?").run(n, pending); },
  finish(r: RunRow) {
    db.prepare("DELETE FROM journal WHERE run = ?").run(`${r.pending}:${r.t0}`);
    db.prepare("DELETE FROM runs WHERE pending = ?").run(r.pending);
  },
};
export const journalStore = {
  load(run: string) {
    return (db.prepare("SELECT key, status, ct, body, err, t, ms FROM journal WHERE run = ? ORDER BY seq ASC").all(run) as Row[]).map((r) => ({ key: r.key, status: r.status, ct: r.ct, body: r.body, err: r.err, t: r.t, ms: r.ms }));
  },
  append(run: string, seq: number, e: { key: string; status: number; ct: string; body: string; err: string; t: number; ms: number }) {
    db.prepare("INSERT OR REPLACE INTO journal (run, seq, key, status, ct, body, err, t, ms) VALUES (?,?,?,?,?,?,?,?,?)").run(run, seq, e.key, e.status, e.ct, e.body, e.err, e.t, e.ms);
  },
};
