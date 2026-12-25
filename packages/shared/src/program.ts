// Hand-written client for the Airlock Anchor program (no Anchor TS dependency).
// Discriminators follow Anchor: sha256("global:<ix>")[0..8], sha256("account:<Name>")[0..8], sha256("event:<Name>")[0..8].
// They are checked against the generated IDL in tests (test/program.test.mjs).

import { sha256 } from "@noble/hashes/sha2.js";
import {
  PublicKey,
  SystemProgram,
  TransactionInstruction,
  type AccountMeta,
} from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, MEMO_PROGRAM_ID, NATIVE_MINT, TOKEN_PROGRAM_ID } from "./constants.js";

const te = new TextEncoder();
/** base58 of any bytes (`PublicKey` only takes 32) */
function base58(b: Uint8Array): string {
  const abc = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = b.reduce((x, y) => (x << 8n) | BigInt(y), 0n), s = "";
  for (; n > 0n; n /= 58n) s = abc[Number(n % 58n)] + s;
  for (const y of b) { if (y !== 0) break; s = "1" + s; }
  return s;
}
export const disc = (ns: "global" | "account" | "event", name: string) => sha256(te.encode(`${ns}:${name}`)).slice(0, 8);

export const IX = {
  initVault: disc("global", "init_vault"),
  createPending: disc("global", "create_pending"),
  openLane: disc("global", "open_lane"),
  rescueLane: disc("global", "rescue_lane"),
  shorten: disc("global", "shorten"),
  extend: disc("global", "extend"),
  refund: disc("global", "refund"),
  release: disc("global", "release"),
  revokeAgent: disc("global", "revoke_agent"),
  revokeGuard: disc("global", "revoke_guard"),
};
export const ACC = { Vault: disc("account", "Vault"), Pending: disc("account", "Pending") };
export const EV = {
  VaultCreated: disc("event", "VaultCreated"),
  PendingCreated: disc("event", "PendingCreated"),
  WindowChanged: disc("event", "WindowChanged"),
  Refunded: disc("event", "Refunded"),
  Released: disc("event", "Released"),
  AgentRevoked: disc("event", "AgentRevoked"),
};

const TOKEN = new PublicKey(TOKEN_PROGRAM_ID);
const ATA_PROGRAM = new PublicKey(ASSOCIATED_TOKEN_PROGRAM_ID);
const WSOL = new PublicKey(NATIVE_MINT);
export const isNativeMint = (mint: PublicKey | string) => (typeof mint === "string" ? mint : mint.toBase58()) === NATIVE_MINT;

// ---------------------------------------------------------------- tiny borsh

class W {
  private parts: Uint8Array[] = [];
  bytes(b: Uint8Array) { this.parts.push(b); return this; }
  u8(n: number) { return this.bytes(Uint8Array.of(n & 0xff)); }
  u64(n: bigint | number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return this.bytes(b); }
  i64(n: bigint | number) { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt(n), true); return this.bytes(b); }
  pk(p: PublicKey) { return this.bytes(p.toBytes()); }
  done() { const len = this.parts.reduce((a, p) => a + p.length, 0); const out = new Uint8Array(len); let o = 0; for (const p of this.parts) { out.set(p, o); o += p.length; } return out; }
}

class R {
  private o = 0;
  private dv: DataView;
  constructor(private b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  skip(n: number) { this.o += n; return this; }
  u8() { return this.b[this.o++]!; }
  bool() { return this.u8() !== 0; }
  u16() { const v = this.dv.getUint16(this.o, true); this.o += 2; return v; }
  u64() { const v = this.dv.getBigUint64(this.o, true); this.o += 8; return v; }
  i64() { const v = this.dv.getBigInt64(this.o, true); this.o += 8; return v; }
  pk() { const p = new PublicKey(this.b.slice(this.o, this.o + 32)); this.o += 32; return p; }
  arr(n: number) { const v = this.b.slice(this.o, this.o + n); this.o += n; return v; }
}

const eq8 = (a: Uint8Array, b: Uint8Array) => a.length >= 8 && b.every((x, i) => a[i] === x);

// ---------------------------------------------------------------- PDAs

export function vaultPda(programId: PublicKey, owner: PublicKey) {
  return PublicKey.findProgramAddressSync([te.encode("vault"), owner.toBytes()], programId)[0];
}
export function pendingPda(programId: PublicKey, vault: PublicKey, nonce: bigint | number) {
  const n = new Uint8Array(8);
  new DataView(n.buffer).setBigUint64(0, BigInt(nonce), true);
  return PublicKey.findProgramAddressSync([te.encode("pending"), vault.toBytes(), n], programId)[0];
}
/**
 * A lane: the permanent address for paying one recipient through Airlock from any wallet. The recipient is part of
 * the address, so it can (and should) be computed on the user's own device instead of being taken from a server.
 */
export function lanePda(programId: PublicKey, vault: PublicKey, recipient: PublicKey, kind: 0 | 1 = 0) {
  return PublicKey.findProgramAddressSync([te.encode("lane"), vault.toBytes(), recipient.toBytes(), Uint8Array.of(kind)], programId)[0];
}
export function ata(owner: PublicKey, mint: PublicKey, tokenProgram = TOKEN) {
  return PublicKey.findProgramAddressSync([owner.toBytes(), tokenProgram.toBytes(), mint.toBytes()], ATA_PROGRAM)[0];
}

// ---------------------------------------------------------------- accounts

export interface VaultAccount {
  owner: PublicKey; agent: PublicKey; guard: PublicKey;
  floorSecs: number; maxSecs: number; nextNonce: bigint; bump: number;
  /** null = a vault of the first program, which has no lanes */
  laneNonce: bigint | null;
}
export interface PendingAccount {
  vault: PublicKey; owner: PublicKey; recipientOwner: PublicKey; mint: PublicKey;
  amount: bigint; nonce: bigint; createdTs: number; floorTs: number; maxTs: number; releaseTs: number;
  isSelf: boolean; kind: 0 | 1; evidenceHash: Uint8Array; decisions: number; bump: number;
  /** came through a lane: a return goes to the owner's wallet, not into the vault */
  fromLane: boolean;
  /** who gets the rent of the closed accounts */
  rentTo: PublicKey;
}

export function decodeVault(data: Uint8Array): VaultAccount {
  if (!eq8(data, ACC.Vault)) throw new Error("not a Vault account");
  const r = new R(data).skip(8);
  return { owner: r.pk(), agent: r.pk(), guard: r.pk(), floorSecs: Number(r.i64()), maxSecs: Number(r.i64()), nextNonce: r.u64(), bump: r.u8(), laneNonce: data.length >= VAULT_SIZE + 8 ? r.u64() : null };
}
export function decodePending(data: Uint8Array): PendingAccount {
  if (!eq8(data, ACC.Pending)) throw new Error("not a Pending account");
  const r = new R(data).skip(8);
  const p = {
    vault: r.pk(), owner: r.pk(), recipientOwner: r.pk(), mint: r.pk(),
    amount: r.u64(), nonce: r.u64(), createdTs: Number(r.i64()), floorTs: Number(r.i64()), maxTs: Number(r.i64()), releaseTs: Number(r.i64()),
    isSelf: r.bool(), kind: r.u8() as 0 | 1, evidenceHash: r.arr(32), decisions: r.u16(), bump: r.u8(),
  };
  // accounts of the first program end here: no lanes, rent back to the owner
  return data.length >= PENDING_SIZE + 33 ? { ...p, fromLane: r.bool(), rentTo: r.pk() } : { ...p, fromLane: false, rentTo: p.owner };
}
export const isPendingAccount = (data: Uint8Array) => eq8(data, ACC.Pending);
/** Sizes in the first program; the current one appends fields, so look accounts up by discriminator, not by size. */
export const VAULT_SIZE = 8 + 32 * 3 + 8 * 3 + 1;
export const PENDING_SIZE = 8 + 32 * 4 + 8 * 6 + 1 + 1 + 32 + 2 + 1;
/** getProgramAccounts filter for all sends that are on the way. */
export const PENDING_FILTER = { memcmp: { offset: 0, bytes: base58(ACC.Pending) } };

// ---------------------------------------------------------------- events

export type AirlockEvent =
  | { name: "VaultCreated"; vault: PublicKey; owner: PublicKey; agent: PublicKey; guard: PublicKey; floorSecs: number; maxSecs: number }
  | { name: "PendingCreated"; pending: PublicKey; vault: PublicKey; owner: PublicKey; recipientOwner: PublicKey; mint: PublicKey; amount: bigint; nonce: bigint; kind: number; floorTs: number; maxTs: number; isSelf: boolean }
  | { name: "WindowChanged"; pending: PublicKey; oldTs: number; newTs: number; evidenceHash: Uint8Array; shortened: boolean }
  | { name: "Refunded"; pending: PublicKey; by: 0 | 1 | 2; evidenceHash: Uint8Array; amount: bigint }
  | { name: "Released"; pending: PublicKey; recipientOwner: PublicKey; amount: bigint; cranker: PublicKey }
  | { name: "AgentRevoked"; vault: PublicKey };

export function decodeEvent(data: Uint8Array): AirlockEvent | null {
  const r = new R(data);
  const d = data.slice(0, 8);
  r.skip(8);
  if (eq8(d, EV.VaultCreated)) return { name: "VaultCreated", vault: r.pk(), owner: r.pk(), agent: r.pk(), guard: r.pk(), floorSecs: Number(r.i64()), maxSecs: Number(r.i64()) };
  if (eq8(d, EV.PendingCreated)) return { name: "PendingCreated", pending: r.pk(), vault: r.pk(), owner: r.pk(), recipientOwner: r.pk(), mint: r.pk(), amount: r.u64(), nonce: r.u64(), kind: r.u8(), floorTs: Number(r.i64()), maxTs: Number(r.i64()), isSelf: r.bool() };
  if (eq8(d, EV.WindowChanged)) return { name: "WindowChanged", pending: r.pk(), oldTs: Number(r.i64()), newTs: Number(r.i64()), evidenceHash: r.arr(32), shortened: r.bool() };
  if (eq8(d, EV.Refunded)) return { name: "Refunded", pending: r.pk(), by: r.u8() as 0 | 1 | 2, evidenceHash: r.arr(32), amount: r.u64() };
  if (eq8(d, EV.Released)) return { name: "Released", pending: r.pk(), recipientOwner: r.pk(), amount: r.u64(), cranker: r.pk() };
  if (eq8(d, EV.AgentRevoked)) return { name: "AgentRevoked", vault: r.pk() };
  return null;
}

/** Parse "Program data: <base64>" lines from transaction logs. */
export function eventsFromLogs(logs: string[]): AirlockEvent[] {
  const out: AirlockEvent[] = [];
  for (const l of logs) {
    const m = /^Program data: (.+)$/.exec(l);
    if (!m) continue;
    try {
      const bytes = Uint8Array.from(atob(m[1]!), (ch) => ch.charCodeAt(0));
      const ev = decodeEvent(bytes);
      if (ev) out.push(ev);
    } catch { /* not ours */ }
  }
  return out;
}

// ---------------------------------------------------------------- instructions

const m = (pubkey: PublicKey, isSigner: boolean, isWritable: boolean): AccountMeta => ({ pubkey, isSigner, isWritable });

export function ixInitVault(programId: PublicKey, owner: PublicKey, a: { floorSecs: number; maxSecs: number; agent: PublicKey; guard: PublicKey }) {
  const vault = vaultPda(programId, owner);
  return new TransactionInstruction({
    programId,
    keys: [m(owner, true, true), m(vault, false, true), m(SystemProgram.programId, false, false)],
    data: Buffer.from(new W().bytes(IX.initVault).i64(a.floorSecs).i64(a.maxSecs).pk(a.agent).pk(a.guard).done()),
  });
}

export function ixCreatePending(programId: PublicKey, a: { owner: PublicKey; mint: PublicKey; recipient: PublicKey; amount: bigint; kind: 0 | 1; nonce: bigint }) {
  const vault = vaultPda(programId, a.owner);
  const pending = pendingPda(programId, vault, a.nonce);
  const ix = new TransactionInstruction({
    programId,
    keys: [
      m(a.owner, true, true),
      m(vault, false, true),
      m(a.mint, false, false),
      m(ata(vault, a.mint), false, true),
      m(a.recipient, false, false),
      m(pending, false, true),
      m(ata(pending, a.mint), false, true),
      m(TOKEN, false, false),
      m(ATA_PROGRAM, false, false),
      m(SystemProgram.programId, false, false),
    ],
    data: Buffer.from(new W().bytes(IX.createPending).u64(a.amount).u8(a.kind).done()),
  });
  return { ix, pending, vault };
}

/** Turn everything of `mint` that lies on a lane into a send. `payer` lends the rent and gets it back. */
export function ixOpenLane(programId: PublicKey, a: { payer: PublicKey; vault: PublicKey; recipient: PublicKey; kind: 0 | 1; mint: PublicKey; laneNonce: bigint; withTokenAccount?: boolean }) {
  const lane = lanePda(programId, a.vault, a.recipient, a.kind);
  const pending = pendingPda(programId, a.vault, a.laneNonce);
  const useAta = a.withTokenAccount ?? !isNativeMint(a.mint);
  const ix = new TransactionInstruction({
    programId,
    keys: [
      m(a.payer, true, true),
      m(a.vault, false, true),
      m(a.mint, false, false),
      m(a.recipient, false, false),
      m(lane, false, true),
      useAta ? m(ata(lane, a.mint), false, true) : m(programId, false, false), // Anchor: the program id stands for "none"
      m(pending, false, true),
      m(ata(pending, a.mint), false, true),
      m(TOKEN, false, false),
      m(ATA_PROGRAM, false, false),
      m(SystemProgram.programId, false, false),
    ],
    data: Buffer.from(new W().bytes(IX.openLane).u8(a.kind).done()),
  });
  return { ix, pending, lane };
}

/** The owner takes back tokens lying on a lane that cannot become a send (e.g. Token-2022). */
export function ixRescueLane(programId: PublicKey, a: { owner: PublicKey; recipient: PublicKey; kind: 0 | 1; mint: PublicKey; tokenProgram?: PublicKey }) {
  const vault = vaultPda(programId, a.owner), lane = lanePda(programId, vault, a.recipient, a.kind), tp = a.tokenProgram ?? TOKEN;
  return new TransactionInstruction({
    programId,
    keys: [m(a.owner, true, false), m(vault, false, false), m(a.mint, false, false), m(a.recipient, false, false), m(lane, false, false), m(ata(lane, a.mint, tp), false, true), m(ata(a.owner, a.mint, tp), false, true), m(tp, false, false)],
    data: Buffer.from(new W().bytes(IX.rescueLane).u8(a.kind).done()),
  });
}

/** What the closing instructions need to know about a send; both come from its account (`decodePending`). */
export interface SendOrigin { fromLane?: boolean; rentTo?: PublicKey }

export function ixWindow(programId: PublicKey, kind: "shorten" | "extend", a: { agent: PublicKey; vault: PublicKey; pending: PublicKey; newTs: number; evidenceHash: Uint8Array }) {
  return new TransactionInstruction({
    programId,
    keys: [m(a.agent, true, false), m(a.vault, false, false), m(a.pending, false, true)],
    data: Buffer.from(new W().bytes(kind === "shorten" ? IX.shorten : IX.extend).i64(a.newTs).bytes(a.evidenceHash).done()),
  });
}

export function ixRefund(programId: PublicKey, a: { signer: PublicKey; vault: PublicKey; owner: PublicKey; pending: PublicKey; mint: PublicKey; evidenceHash?: Uint8Array } & SendOrigin) {
  const refundTo = !a.fromLane ? ata(a.vault, a.mint) : isNativeMint(a.mint) ? a.owner : ata(a.owner, a.mint);
  return new TransactionInstruction({
    programId,
    keys: [
      m(a.signer, true, true),
      m(a.vault, false, false),
      m(a.pending, false, true),
      m(a.rentTo ?? a.owner, false, true),
      m(a.mint, false, false),
      m(ata(a.pending, a.mint), false, true),
      m(refundTo, false, true),
      m(TOKEN, false, false),
    ],
    data: Buffer.from(new W().bytes(IX.refund).bytes(a.evidenceHash ?? new Uint8Array(32)).done()),
  });
}

/** Deliver after release_ts. Tokens need the recipient's ATA to exist (prepend `ixCreateAtaIdempotent`);
 *  SOL is unwrapped straight into the recipient's wallet. */
export function ixRelease(programId: PublicKey, a: { cranker: PublicKey; vault: PublicKey; owner: PublicKey; pending: PublicKey; recipient: PublicKey; mint: PublicKey } & SendOrigin) {
  return new TransactionInstruction({
    programId,
    keys: [
      m(a.cranker, true, true),
      m(a.vault, false, false),
      m(a.pending, false, true),
      m(a.rentTo ?? a.owner, false, true),
      m(a.recipient, false, true),
      m(a.mint, false, false),
      m(ata(a.pending, a.mint), false, true),
      m(isNativeMint(a.mint) ? a.recipient : ata(a.recipient, a.mint), false, true),
      m(TOKEN, false, false),
    ],
    data: Buffer.from(IX.release),
  });
}

export function ixOwnerOnly(programId: PublicKey, kind: "revokeAgent" | "revokeGuard", owner: PublicKey) {
  return new TransactionInstruction({
    programId,
    keys: [m(owner, true, false), m(vaultPda(programId, owner), false, true)],
    data: Buffer.from(IX[kind]),
  });
}

/** Idempotent ATA creation (owner may be off-curve, e.g. the vault PDA). */
export function ixCreateAtaIdempotent(payer: PublicKey, owner: PublicKey, mint: PublicKey) {
  return new TransactionInstruction({
    programId: ATA_PROGRAM,
    keys: [m(payer, true, true), m(ata(owner, mint), false, true), m(owner, false, false), m(mint, false, false), m(SystemProgram.programId, false, false), m(TOKEN, false, false)],
    data: Buffer.from([1]),
  });
}

/** SPL `TransferChecked` (classic token program). */
export function ixTransferChecked(a: { source: PublicKey; mint: PublicKey; dest: PublicKey; owner: PublicKey; amount: bigint; decimals: number }) {
  return new TransactionInstruction({
    programId: TOKEN,
    keys: [m(a.source, false, true), m(a.mint, false, false), m(a.dest, false, true), m(a.owner, true, false)],
    data: Buffer.from(new W().u8(12).u64(a.amount).u8(a.decimals).done()),
  });
}

/** SPL `SyncNative`: after lamports are sent to a wSOL account, make its token balance match. */
export function ixSyncNative(account: PublicKey) {
  return new TransactionInstruction({ programId: TOKEN, keys: [m(account, false, true)], data: Buffer.from([17]) });
}

/** Move `lamports` of SOL into `owner`'s wSOL account (created if missing), all in the caller's transaction. */
export function ixsWrapSol(payer: PublicKey, owner: PublicKey, lamports: bigint) {
  const dest = ata(owner, WSOL);
  return [
    ixCreateAtaIdempotent(payer, owner, WSOL),
    SystemProgram.transfer({ fromPubkey: payer, toPubkey: dest, lamports }),
    ixSyncNative(dest),
  ];
}

export function ixMemo(text: string, signer?: PublicKey) {
  return new TransactionInstruction({
    programId: new PublicKey(MEMO_PROGRAM_ID),
    keys: signer ? [m(signer, true, false)] : [],
    data: Buffer.from(te.encode(text)),
  });
}

export const AIRLOCK_ERRORS: Record<number, string> = {
  6000: "BadSettings", 6001: "ZeroAmount", 6002: "BadKind", 6003: "InsufficientFunds", 6004: "UnsupportedToken",
  6005: "BadRecipient", 6006: "WindowClosed", 6007: "SelfWithdrawal", 6008: "BadTs", 6009: "NoEvidence",
  6010: "Unauthorized", 6011: "NotAPerson", 6012: "TooEarly", 6013: "Overflow", 6014: "AmountTooSmall", 6015: "BadRecipientAccount",
  6016: "BadRefundAccount", 6017: "BadLaneAccount",
};

export const toHex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
