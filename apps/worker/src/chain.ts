// Cluster connection + helpers to read Pending accounts and send agent / crank transactions.

import { Connection, PublicKey, Transaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { AIRLOCK_ERRORS, decodePending, decodeVault, fromUnits, isPendingAccount, toHex, type FlightDto, type PendingAccount, type TokenInfo } from "@airlock/shared";
import { AGENT, PROGRAM_ID, RPC_URL, RPC_WS_URL } from "./env.js";
import { kv } from "./db.js";
import { pause } from "./runtime.js";

// the fetch indirection lets the runtime count / journal every request (see runtime.ts)
export const conn = new Connection(RPC_URL, { commitment: "confirmed", wsEndpoint: RPC_WS_URL, fetch: (...a: Parameters<typeof fetch>) => globalThis.fetch(...a) });

export function pendingToFlight(pending: string, p: PendingAccount, token: TokenInfo): Omit<FlightDto, "decision" | "evidenceHash" | "card" | "label" | "lastTx" | "updatedAt"> {
  return {
    pending, vault: p.vault.toBase58(), owner: p.owner.toBase58(), recipient: p.recipientOwner.toBase58(), mint: p.mint.toBase58(),
    symbol: token.symbol, decimals: token.decimals, amount: fromUnits(p.amount, token.decimals), nonce: Number(p.nonce), createdTs: p.createdTs, floorTs: p.floorTs, maxTs: p.maxTs,
    releaseTs: p.releaseTs, isSelf: p.isSelf, kind: p.kind, fromLane: p.fromLane, status: "in_air",
  };
}

export const evidenceHex = (p: PendingAccount) => (p.evidenceHash.some((b) => b) ? toHex(p.evidenceHash) : null);

export async function fetchPending(pending: string): Promise<PendingAccount | null> {
  const info = await conn.getAccountInfo(new PublicKey(pending), "confirmed");
  if (!info || !info.owner.equals(PROGRAM_ID) || !isPendingAccount(info.data)) return null;
  return decodePending(info.data);
}

/**
 * Log lines of a transaction. Asked for directly, because web3.js refuses transaction versions it does not know:
 * one such transaction next to a transfer would then keep us from ever reading how the transfer ended.
 */
export async function txLogs(signature: string): Promise<string[]> {
  const r = await globalThis.fetch(RPC_URL, {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: "1", method: "getTransaction", params: [signature, { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 }] }),
  });
  const j = (await r.json()) as { result?: { meta?: { logMessages?: string[] | null } | null } | null; error?: { message?: string } };
  if (j.error) throw new Error(`getTransaction: ${j.error.message ?? "error"}`);
  return j.result?.meta?.logMessages ?? [];
}

export async function fetchVaultAgent(vault: string): Promise<string | null> {
  const info = await conn.getAccountInfo(new PublicKey(vault), "confirmed");
  if (!info) return null;
  try { return decodeVault(info.data).agent.toBase58(); } catch { return null; }
}

const NO_AGENT = PublicKey.default.toBase58();
const vaultKey = (vault: string) => `vault:${AGENT?.publicKey.toBase58()}:${vault}`;
/** What we already know, without asking the chain. */
export const knownForeign = (vault: string) => !!AGENT && kv.get(vaultKey(vault)) === "foreign";

/**
 * True when the vault names somebody else's agent: we neither check its transfers nor pay for delivering them.
 * A vault whose owner removed the agent stays ours, its transfers still have to arrive. On-chain an agent can be
 * removed but never replaced, so the answer is final and kept. Throws when the chain does not answer.
 */
export async function isForeignVault(vault: string): Promise<boolean> {
  if (!AGENT) return false;
  const known = kv.get(vaultKey(vault));
  if (known) return known === "foreign";
  const agent = await fetchVaultAgent(vault);
  if (!agent) throw new Error(`vault ${vault.slice(0, 8)}… is not readable yet`);
  const foreign = agent !== NO_AGENT && agent !== AGENT.publicKey.toBase58();
  kv.set(vaultKey(vault), foreign ? "foreign" : "ours");
  return foreign;
}

/** Current cluster time (validator clock can drift from wall clock on localnet). */
export async function chainNow(): Promise<number> {
  try {
    const slot = await conn.getSlot("confirmed");
    const t = await conn.getBlockTime(slot);
    if (t) return t;
  } catch { /* fall through */ }
  return Math.floor(Date.now() / 1000);
}

export function explainTxError(e: unknown): string {
  const s = String((e as any)?.message ?? e);
  const m = /custom program error: 0x([0-9a-f]+)/i.exec(s);
  if (m) return AIRLOCK_ERRORS[parseInt(m[1]!, 16)] ?? s;
  const c = /"Custom":\s*(\d+)/.exec(s);
  if (c) return AIRLOCK_ERRORS[Number(c[1])] ?? s;
  if (/no record of a prior credit/i.test(s)) return "fee payer has no SOL";
  const one = s.replace(/\s+/g, " ").replace(/ Catch the `SendTransactionError`.*$/, "").trim();
  return one.length > 240 ? one.slice(0, 240) + "…" : one;
}

/** The program or the runtime refused the transaction (as opposed to: the RPC did not answer). */
export const isRejected = (e: unknown) => /simulation failed|custom program error|"Custom"|InstructionError/i.test(String((e as any)?.message ?? e));

/**
 * Wait until a signature is confirmed by polling (no websocket: works on every runtime, and every poll is a
 * plain request that the runtime can count). Throws when the transaction failed or never showed up.
 */
export async function confirmSig(sig: string, maxPolls = 25): Promise<void> {
  for (let i = 0; i < maxPolls; i++) {
    const { value } = await conn.getSignatureStatuses([sig]);
    const st = value[0];
    if (st?.err) throw new Error(`Transaction ${sig.slice(0, 8)}… failed: ${JSON.stringify(st.err)}`);
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized")) return;
    await pause(i < 3 ? 900 : 1500);
  }
  throw new Error(`Transaction ${sig.slice(0, 8)}… was not confirmed in time`);
}

export async function sendTx(ixs: TransactionInstruction[], signers: Keypair[], maxPolls?: number): Promise<string> {
  const tx = new Transaction().add(...ixs);
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0]!.publicKey;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  await confirmSig(sig, maxPolls);
  return sig;
}

/** Localnet only: make sure a fee payer has SOL (fresh ledgers start empty). */
export async function topUpLocal(pk: PublicKey, minSol = 0.5, sol = 5): Promise<void> {
  try {
    if ((await conn.getBalance(pk, "confirmed")) >= minSol * 1e9) return;
    const sig = await conn.requestAirdrop(pk, sol * 1e9);
    await confirmSig(sig);
  } catch { /* best effort */ }
}
