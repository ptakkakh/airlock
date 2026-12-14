// SQLite (node:sqlite, no native build): flights, decisions, radio log, owner cache, telegram links, sampler.
import { DatabaseSync } from "node:sqlite";
import type { Decision, ExplanationCard, FlightDto, FlightStatus, RadioLine } from "@airlock/shared";
import { DB_PATH } from "./env.js";

export const db = new DatabaseSync(DB_PATH);
db.exec(`
PRAGMA journal_mode = WAL;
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
`);
// Airlock started as USDC-only: rows from that time are USDC with 6 decimals.
for (const col of ["symbol TEXT DEFAULT 'USDC'", "decimals INTEGER DEFAULT 6"]) {
  try { db.exec(`ALTER TABLE flights ADD COLUMN ${col}`); } catch { /* already there */ }
}

type Row = Record<string, any>;

export function rowToDto(r: Row): FlightDto {
  return {
    pending: r.pending, vault: r.vault, owner: r.owner, recipient: r.recipient, mint: r.mint, symbol: r.symbol ?? "USDC", decimals: r.decimals ?? 6, amount: r.amount, nonce: r.nonce,
    createdTs: r.created_ts, floorTs: r.floor_ts, maxTs: r.max_ts, releaseTs: r.release_ts, isSelf: !!r.is_self, kind: r.kind,
    status: r.status, decision: r.decision, evidenceHash: r.evidence_hash, card: r.card ? (JSON.parse(r.card) as ExplanationCard) : null,
    label: r.label, lastTx: r.last_tx, updatedAt: r.updated_at,
  };
}

export const flights = {
  upsert(f: Omit<FlightDto, "decision" | "evidenceHash" | "card" | "label" | "lastTx" | "updatedAt"> & { lastTx?: string | null }) {
    db.prepare(`INSERT INTO flights (pending, vault, owner, recipient, mint, symbol, decimals, amount, nonce, created_ts, floor_ts, max_ts, release_ts, is_self, kind, status, last_tx, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(pending) DO UPDATE SET release_ts=excluded.release_ts, updated_at=excluded.updated_at`)
      .run(f.pending, f.vault, f.owner, f.recipient, f.mint, f.symbol, f.decimals, f.amount, f.nonce, f.createdTs, f.floorTs, f.maxTs, f.releaseTs, f.isSelf ? 1 : 0, f.kind, f.status, f.lastTx ?? null, now());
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
};

export const now = () => Math.floor(Date.now() / 1000);
