// Protected addresses ("lanes"). The owner asks once, signed, for an address that belongs to one recipient; later
// they pay it from any wallet. Every tick we look at these addresses, and what lies there becomes a normal send:
// held, checked, delivered or returned. The recipient is part of the address (a program derived address), so
// nothing here can redirect money; the worst a broken worker can do is to leave it lying there.

import { PublicKey } from "@solana/web3.js";
import { ata, decodeVault, ixOpenLane, KNOWN_TOKENS, lanePda, NATIVE_MINT, vaultPda } from "@airlock/shared";
import { AGENT, CLUSTER, CRANK, PROGRAM_ID, USDC_MINT } from "./env.js";
import { conn, explainTxError, isRejected, sendTx } from "./chain.js";
import { kv, lanes, retry, type LaneRow } from "./db.js";
import { upsertFromChain } from "./listener.js";
import { notifyBot } from "./notify.js";
import { flights } from "./db.js";
import { remaining } from "./runtime.js";

export const MAX_LANES_PER_OWNER = 50;
/** Smaller deposits stay on the lane until more arrives: opening a send costs us fees and ties up rent. */
export const MIN_SOL = 5_000_000n;
const minimumOf = (t: { mint: string; decimals: number; stable?: boolean }) => (t.mint === NATIVE_MINT ? MIN_SOL : t.stable ? 5n * 10n ** BigInt(t.decimals - 1) : 1n);

/** The configured USDC (USDC_MINT) takes the place of the listed one, as it does in the web app. */
const TOKENS = KNOWN_TOKENS[CLUSTER].map((t, i, all) =>
  t.symbol === "USDC" && i === all.findIndex((x) => x.symbol === "USDC") && !all.some((x) => x.mint === USDC_MINT.toBase58()) ? { ...t, mint: USDC_MINT.toBase58() } : t);
/** Accounts to look at per lane: the address itself (SOL) and its account of every known token (wSOL included). */
const WIDTH = 1 + TOKENS.length;
const LANES_PER_CALL = Math.floor(100 / WIDTH);
/** Requests one tick may spend on looking; with more lanes than that, each tick continues where the last one stopped. */
const LOOKS_PER_TICK = 4;
const POLLS = 8;
/** vault, blockhash, send, polls, then reading the new send: account, vault, a message or two */
export const OPEN_COST = 3 + POLLS + 4;

const NO_AGENT = PublicKey.default.toBase58();

/** Remember an address. It is derived here again, never taken from the request. Throws with a readable reason. */
export async function addLane(o: { owner: string; recipient: string; kind: 0 | 1; label: string | null }): Promise<LaneRow> {
  const vault = vaultPda(PROGRAM_ID, new PublicKey(o.owner));
  if (o.recipient === o.owner || o.recipient === vault.toBase58()) throw new Error("the recipient must be somebody else");
  const address = lanePda(PROGRAM_ID, vault, new PublicKey(o.recipient), o.kind).toBase58();
  const known = lanes.get(address);
  if (!known) {
    if (lanes.byOwner(o.owner).length >= MAX_LANES_PER_OWNER) throw new Error(`at most ${MAX_LANES_PER_OWNER} protected addresses per wallet`);
    const info = await conn.getAccountInfo(vault, "confirmed");
    if (!info || !info.owner.equals(PROGRAM_ID)) throw new Error("this wallet has no Airlock account yet");
    const v = decodeVault(info.data), agent = v.agent.toBase58();
    if (v.laneNonce === null) throw new Error("this Airlock program has no protected addresses");
    if (!AGENT || (agent !== NO_AGENT && agent !== AGENT.publicKey.toBase58())) throw new Error("this Airlock account uses another agent");
  }
  lanes.put({ address, owner: o.owner, vault: vault.toBase58(), recipient: o.recipient, kind: o.kind, label: o.label });
  return lanes.get(address)!;
}

interface Deposit { lane: LaneRow; mint: string; symbol: string; withTokenAccount: boolean }
const tokenAmount = (d: Buffer | Uint8Array | undefined) => (d && d.length >= 72 ? Buffer.from(d).readBigUInt64LE(64) : 0n);

/** What lies on these lanes and is worth opening. */
async function look(rows: LaneRow[]): Promise<Deposit[]> {
  const keys = rows.flatMap((l) => { const a = new PublicKey(l.address); return [a, ...TOKENS.map((t) => ata(a, new PublicKey(t.mint)))]; });
  const infos = await conn.getMultipleAccountsInfo(keys, "confirmed");
  return rows.flatMap((lane, i) => TOKENS.flatMap((t, j) => {
    const inAccount = tokenAmount(infos[i * WIDTH + 1 + j]?.data);
    const amount = inAccount + (t.mint === NATIVE_MINT ? BigInt(infos[i * WIDTH]?.lamports ?? 0) : 0n);
    return amount >= minimumOf(t) ? [{ lane, mint: t.mint, symbol: t.symbol, withTokenAccount: inAccount > 0n }] : [];
  }));
}

async function open(d: Deposit): Promise<string> {
  const vault = new PublicKey(d.lane.vault);
  const info = await conn.getAccountInfo(vault, "confirmed");
  if (!info) throw new Error("the Airlock account is not readable");
  const laneNonce = decodeVault(info.data).laneNonce;
  if (laneNonce === null) throw new Error("custom program error: this vault has no lanes");
  const { ix, pending } = ixOpenLane(PROGRAM_ID, {
    payer: CRANK!.publicKey, vault, recipient: new PublicKey(d.lane.recipient), kind: d.lane.kind, mint: new PublicKey(d.mint), laneNonce, withTokenAccount: d.withTokenAccount,
  });
  const sig = await sendTx([ix], [CRANK!], POLLS);
  const id = pending.toBase58();
  // a node may show the new account a moment later; reconciliation finds it then
  if ((await upsertFromChain(id, sig)).found) announceLaneSend(id);
  return id;
}

/** The sender paid from another app and sees nothing of ours, so this message is how they learn that we noticed. Once. */
export function announceLaneSend(pending: string): void {
  const f = flights.get(pending);
  if (!f?.fromLane || f.status !== "in_air" || kv.get(`told:${pending}`)) return;
  kv.set(`told:${pending}`, "1");
  void notifyBot({ type: "started", pending, owner: f.owner, recipient: f.recipient, amount: f.amount, symbol: f.symbol });
}

export interface LaneResult { opened: string[]; /** why opening as a whole does not work, null = it does */ problem: string | null }

/** Turn deposits into sends. `reserve` = outgoing requests to leave for the rest of the invocation (Cloudflare). */
export async function openLanes(reserve = 0): Promise<LaneResult> {
  const r: LaneResult = { opened: [], problem: null };
  if (!CRANK || !lanes.count()) return r;
  const found: Deposit[] = [];
  let after = Number(kv.get("lanes:after") ?? 0);
  for (let i = 0; i < LOOKS_PER_TICK && remaining() >= reserve + 1; i++) {
    const rows = lanes.page(after, LANES_PER_CALL);
    if (rows.length) found.push(...await look(rows));
    after = rows.length < LANES_PER_CALL ? 0 : rows[rows.length - 1]!.id;
    if (!after) break;
  }
  kv.set("lanes:after", String(after));
  for (const d of found) {
    const key = `lane:${d.lane.address}:${d.mint}`;
    if (!retry.due(key)) continue;
    if (remaining() < reserve + OPEN_COST) break; // the money waits on its address for the next tick
    try {
      r.opened.push(await open(d));
      retry.clear(key);
    } catch (e) {
      const why = explainTxError(e);
      console.warn(`[lanes] ${d.lane.address.slice(0, 6)} ${d.symbol}: ${why}`);
      if (why === "fee payer has no SOL" || /insufficient (funds|lamports)/i.test(String((e as Error)?.message ?? e))) { r.problem = "the crank wallet has too little SOL to open a send"; break; }
      if (isRejected(e)) retry.fail(key, why, 3600); else r.problem = `a deposit was not opened: ${why}`;
    }
  }
  return r;
}
