// Cluster connection + helpers to read Pending accounts and send agent / crank transactions.

import { Connection, PublicKey, Transaction, type Keypair, type TransactionInstruction } from "@solana/web3.js";
import { AIRLOCK_ERRORS, decodePending, decodeVault, fromUnits, isPendingAccount, toHex, type FlightDto, type PendingAccount, type TokenInfo } from "@airlock/shared";
import { PROGRAM_ID, RPC_URL, RPC_WS_URL } from "./env.js";
import { pause } from "./runtime.js";

// the fetch indirection lets the runtime count / journal every request (see runtime.ts)
export const conn = new Connection(RPC_URL, { commitment: "confirmed", wsEndpoint: RPC_WS_URL, fetch: (...a: Parameters<typeof fetch>) => globalThis.fetch(...a) });

export function pendingToFlight(pending: string, p: PendingAccount, token: TokenInfo): Omit<FlightDto, "decision" | "evidenceHash" | "card" | "label" | "lastTx" | "updatedAt"> {
  return {
    pending, vault: p.vault.toBase58(), owner: p.owner.toBase58(), recipient: p.recipientOwner.toBase58(), mint: p.mint.toBase58(),
    symbol: token.symbol, decimals: token.decimals, amount: fromUnits(p.amount, token.decimals), nonce: Number(p.nonce), createdTs: p.createdTs, floorTs: p.floorTs, maxTs: p.maxTs,
    releaseTs: p.releaseTs, isSelf: p.isSelf, kind: p.kind, status: "in_air",
  };
}

export const evidenceHex = (p: PendingAccount) => (p.evidenceHash.some((b) => b) ? toHex(p.evidenceHash) : null);

export async function fetchPending(pending: string): Promise<PendingAccount | null> {
  const info = await conn.getAccountInfo(new PublicKey(pending), "confirmed");
  if (!info || !info.owner.equals(PROGRAM_ID) || !isPendingAccount(info.data)) return null;
  return decodePending(info.data);
}

export async function fetchVaultAgent(vault: string): Promise<string | null> {
  const info = await conn.getAccountInfo(new PublicKey(vault), "confirmed");
  if (!info) return null;
  try { return decodeVault(info.data).agent.toBase58(); } catch { return null; }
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

export async function sendTx(ixs: TransactionInstruction[], signers: Keypair[]): Promise<string> {
  const tx = new Transaction().add(...ixs);
  const { blockhash } = await conn.getLatestBlockhash("confirmed");
  tx.recentBlockhash = blockhash;
  tx.feePayer = signers[0]!.publicKey;
  tx.sign(...signers);
  const sig = await conn.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
  await confirmSig(sig);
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
