"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, Transaction, type TransactionInstruction } from "@solana/web3.js";
import {
  ata, decodePending, decodeVault, ixCreateAtaIdempotent, ixCreatePending, ixInitVault, ixOwnerOnly, ixRefund,
  ixTransferChecked, vaultPda, AIRLOCK_ERRORS, PENDING_SIZE, type FlightDto, type VaultAccount,
} from "@airlock/shared";
import { CLUSTER, PROGRAM_ID, USDC_MINT } from "./config";
import type { Key } from "./i18n";
import { api } from "./api";

export const AGENT_PUBKEY = new PublicKey(process.env.NEXT_PUBLIC_AGENT_PUBKEY || "9RfTuwNMW684NjYCJXy5L3T7pFSbe42f3JqLpArxWFEJ");
export const GUARD_PUBKEY = new PublicKey(process.env.NEXT_PUBLIC_GUARD_PUBKEY || "VbeCKnMc3Eczueq2qHdM6pRgciFbTwgAvY8MaHoATFw");

export function isSignatureCancelled(e: unknown): boolean {
  const error = e as { code?: number; message?: string; error?: { code?: number }; cause?: { code?: number } } | null;
  return error?.code === 4001 || error?.error?.code === 4001 || error?.cause?.code === 4001 ||
    /user (?:rejected|denied|cancelled|canceled)|rejected the request|signature cancel(?:l)?ed/i.test(String(error?.message ?? e));
}

const NETWORK_NAME = CLUSTER === "mainnet-beta" ? "Solana Mainnet" : CLUSTER === "devnet" ? "Solana Devnet" : "Localnet";
export const WRONG_NETWORK =
  `Your wallet is on a different network. Switch it to ${NETWORK_NAME} (in Phantom: Settings → Developer Settings → Testnet Mode) and try again.`;

// Store the key, not a string in the language selected when the request started.
export function explainError(e: unknown): Key {
  const s = String((e as { message?: string })?.message ?? e);
  if (isSignatureCancelled(e)) return "cancelledSignature";
  if (s === WRONG_NETWORK) return "networkMismatch";
  if (/blockhash not found|block height exceeded|has expired/i.test(s)) return "expired";
  if (/Wallet not connected/i.test(s)) return "walletMissing";
  if (/No hangar yet/i.test(s)) return "noVault";
  if (/insufficient (lamports|SOL)|insufficient funds for (fee|rent)/i.test(s)) return "insufficientSol";
  if (/insufficient funds/i.test(s)) return "InsufficientFunds";
  if (/429|rate limit|too many requests/i.test(s)) return "tooMany";
  if (/failed to fetch|network error|timeout|service unavailable/i.test(s)) return "rpcUnavailable";
  if (/api key|apiKey|sk-or-/i.test(s)) return "badKey";
  if (/model id|invalid model/i.test(s)) return "badModel";
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(s);
  const name = code && AIRLOCK_ERRORS[parseInt(code[1]!, 16)];
  if (name && Object.hasOwn(programMessages, name)) return programMessages[name as keyof typeof programMessages];
  return "failed";
}

const programMessages = {
  BadSettings: "BadSettings", ZeroAmount: "ZeroAmount", BadKind: "BadKind", InsufficientFunds: "InsufficientFunds",
  MintNotAllowed: "MintNotAllowed", BadRecipient: "BadRecipient", WindowClosed: "WindowClosed",
  SelfWithdrawal: "SelfWithdrawal", BadTs: "BadTs", NoEvidence: "NoEvidence", Unauthorized: "Unauthorized",
  NotAPerson: "NotAPerson", TooEarly: "TooEarly", Overflow: "Overflow",
} satisfies Record<string, Key>;

export function useSendTx() {
  const { connection } = useConnection();
  const { publicKey, signTransaction, sendTransaction } = useWallet();
  return useCallback(
    async (ixs: TransactionInstruction[]) => {
      if (!publicKey) throw new Error("Wallet not connected");
      let { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
      const tx = new Transaction({ feePayer: publicKey, recentBlockhash: blockhash }).add(...ixs);
      let sig: string;
      if (signTransaction) {
        // sign in the wallet, send through our RPC (works on any cluster the app is configured for)
        const signed = await signTransaction(tx);
        // Wallets may swap in their own blockhash. Fine if our network knows it; if not, the wallet is on another network.
        if (signed.recentBlockhash && signed.recentBlockhash !== blockhash) {
          const known = await connection.isBlockhashValid(signed.recentBlockhash, { commitment: "processed" }).catch(() => null);
          if (known && !known.value) throw new Error(WRONG_NETWORK);
          if (known?.value) { blockhash = signed.recentBlockhash; lastValidBlockHeight = (await connection.getLatestBlockhash("confirmed")).lastValidBlockHeight; }
        }
        sig = await connection.sendRawTransaction(signed.serialize(), { skipPreflight: false });
      } else {
        sig = await sendTransaction(tx, connection);
      }
      const res = await connection.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
      if (res.value.err) throw new Error(`Transaction failed: ${JSON.stringify(res.value.err)}`);
      return sig;
    },
    [connection, publicKey, signTransaction, sendTransaction],
  );
}

/** A plain USDC transfer of the wallet that did not go through Airlock: shown, never protected. */
export interface WalletTransfer { sig: string; ts: number; amount: number; counterparty: string | null; airlock: boolean }

/** Recent USDC movements of the wallet's token account that don't touch the Airlock program. */
// Parsed transactions never change: read each one once (public RPCs rate-limit hard).
const seen = new Map<string, WalletTransfer | null>();

export async function walletTransfers(conn: Connection, owner: PublicKey, limit = 10): Promise<WalletTransfer[]> {
  const account = ata(owner, USDC_MINT);
  const sigs = (await conn.getSignaturesForAddress(account, { limit }, "confirmed")).filter((s) => !s.err);
  const fresh = sigs.filter((s) => !seen.has(s.signature));
  const txs = fresh.length ? await conn.getParsedTransactions(fresh.map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 }) : [];
  const me = owner.toBase58(), mint = USDC_MINT.toBase58(), program = PROGRAM_ID.toBase58();
  const vault = vaultPda(PROGRAM_ID, owner).toBase58();
  txs.forEach((tx, i) => {
    const sig = fresh[i]!.signature;
    if (!tx?.meta) return; // not cached: try again next time
    seen.set(sig, null);
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    if (keys.includes(program)) return; // Airlock's own sends are listed from the program
    const bal = (list: typeof tx.meta.preTokenBalances) => (list ?? []).filter((b) => b.mint === mint);
    const mine = (list: typeof tx.meta.preTokenBalances) => Number(bal(list).find((b) => b.owner === me)?.uiTokenAmount.amount ?? 0);
    const delta = (mine(tx.meta.postTokenBalances) - mine(tx.meta.preTokenBalances)) / 1e6;
    if (!delta) return;
    const other = bal(delta < 0 ? tx.meta.postTokenBalances : tx.meta.preTokenBalances).find((b) => b.owner && b.owner !== me)?.owner
      ?? bal(tx.meta.postTokenBalances).find((b) => b.owner && b.owner !== me)?.owner ?? null;
    // A plain transfer to or from your own Airlock account is a move between your accounts, not a payment.
    seen.set(sig, { sig, ts: tx.blockTime ?? 0, amount: delta, counterparty: other, airlock: other === vault });
  });
  return sigs.map((s) => seen.get(s.signature)).filter((w): w is WalletTransfer => !!w);
}

let lastPlain: { owner: string; items: WalletTransfer[] } | undefined;

export function useWalletTransfers(): WalletTransfer[] & { loaded?: boolean } {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const cached = publicKey && lastPlain?.owner === publicKey.toBase58() ? lastPlain.items : null;
  const [items, setItems] = useState<WalletTransfer[] | null>(cached);
  useEffect(() => {
    if (!publicKey) return setItems([]);
    let live = true;
    const owner = publicKey.toBase58();
    const load = () => document.hidden ? undefined : walletTransfers(connection, publicKey)
      .then((r) => { lastPlain = { owner, items: r }; if (live) setItems(r); })
      .catch(() => { if (live) setItems((x) => x ?? []); });
    void load();
    const id = setInterval(load, 30000);
    return () => { live = false; clearInterval(id); };
  }, [connection, publicKey]);
  return Object.assign([...(items ?? [])], { loaded: items !== null });
}

export interface HangarState {
  loading: boolean;
  vault: VaultAccount | null;
  vaultAddress: PublicKey | null;
  hangarBalance: number;
  walletBalance: number;
  flights: FlightDto[];
  workerOnline: boolean;
  /** The first read keeps failing (e.g. the RPC rate-limits): show it instead of loading forever. */
  stalled: boolean;
  refresh: () => Promise<void>;
}

async function tokenBalance(conn: ReturnType<typeof useConnection>["connection"], account: PublicKey) {
  try {
    const r = await conn.getTokenAccountBalance(account, "confirmed");
    return Number(r.value.amount) / 10 ** r.value.decimals;
  } catch {
    return 0;
  }
}

/** Read flights straight from the chain (fallback when the tower/worker is offline). */
async function chainFlights(conn: ReturnType<typeof useConnection>["connection"], owner: PublicKey): Promise<FlightDto[]> {
  const accs = await conn.getProgramAccounts(PROGRAM_ID, {
    commitment: "confirmed",
    filters: [{ dataSize: PENDING_SIZE }, { memcmp: { offset: 8 + 32, bytes: owner.toBase58() } }],
  });
  return accs.map(({ pubkey, account }) => {
    const p = decodePending(account.data);
    return {
      pending: pubkey.toBase58(), vault: p.vault.toBase58(), owner: p.owner.toBase58(), recipient: p.recipientOwner.toBase58(),
      mint: p.mint.toBase58(), amount: Number(p.amount) / 1e6, nonce: Number(p.nonce), createdTs: p.createdTs, floorTs: p.floorTs,
      maxTs: p.maxTs, releaseTs: p.releaseTs, isSelf: p.isSelf, kind: p.kind, status: "in_air", decision: null,
      evidenceHash: p.evidenceHash.some((b) => b) ? [...p.evidenceHash].map((b) => b.toString(16).padStart(2, "0")).join("") : null,
      card: null, label: null, lastTx: null, updatedAt: p.createdTs,
    } satisfies FlightDto;
  });
}

type Connection = ReturnType<typeof useConnection>["connection"];

async function readHangar(connection: Connection, publicKey: PublicKey) {
  const vaultAddress = vaultPda(PROGRAM_ID, publicKey);
  const history = api.flights(publicKey.toBase58()).catch(() => null);
  const [info, hangarBalance, walletBalance] = await Promise.all([
    connection.getAccountInfo(vaultAddress, "confirmed"),
    tokenBalance(connection, ata(vaultAddress, USDC_MINT)),
    tokenBalance(connection, ata(publicKey, USDC_MINT)),
  ]);
  const vault = info ? decodeVault(info.data) : null;
  // A new wallet can start onboarding without waiting for the history service.
  const records = vault ? await history : null;
  const flights = records ?? (vault ? await chainFlights(connection, publicKey).catch(() => []) : []);
  flights.sort((a, b) => b.createdTs - a.createdTs);
  return { loading: false, vault, vaultAddress, hangarBalance, walletBalance, flights, workerOnline: records !== null };
}

// Share only the first read across navigation and StrictMode effect replay.
// User-triggered refreshes after transactions always go straight to the network.
let warm: { connection: Connection; owner: string; result: ReturnType<typeof readHangar> } | undefined;

export function warmHangar(connection: Connection, owner: PublicKey) {
  const entry = { connection, owner: owner.toBase58(), result: readHangar(connection, owner) };
  warm = entry;
  const clear = () => { if (warm === entry) warm = undefined; };
  entry.result.catch(clear);
  setTimeout(clear, 1800);
}

let lastHangar: { owner: string; state: Omit<HangarState, "refresh" | "stalled"> } | undefined;

export function useHangar(): HangarState {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  // Tabs remount this hook: start from the last read of this wallet and refresh it quietly, so screens don't blank out.
  const [state, setStateRaw] = useState<Omit<HangarState, "refresh" | "stalled">>(() =>
    publicKey && lastHangar?.owner === publicKey.toBase58() ? lastHangar.state : {
      loading: true, vault: null, vaultAddress: null, hangarBalance: 0, walletBalance: 0, flights: [], workerOnline: false,
    });
  const setState: typeof setStateRaw = (next) => setStateRaw((prev) => {
    const v = typeof next === "function" ? next(prev) : next;
    if (publicKey && !v.loading) lastHangar = { owner: publicKey.toBase58(), state: v };
    return v;
  });

  const [stalled, setStalled] = useState(false);
  const load = useCallback(async (initial = false) => {
    if (!publicKey) return setState((s) => ({ ...s, loading: false, vault: null, flights: [] }));
    const pending = initial && warm?.connection === connection && warm.owner === publicKey.toBase58()
      ? warm.result : undefined;
    if (pending) {
      // Allow same-turn effect replay, then drop the handoff before any later navigation.
      queueMicrotask(() => { if (warm?.result === pending) warm = undefined; });
    }
    const result = await (pending ?? readHangar(connection, publicKey));
    setState(result);
    setStalled(false);
  }, [connection, publicKey]);

  const refresh = useCallback(() => load(), [load]);
  useEffect(() => {
    // A failed RPC read must not be interpreted as a wallet with no vault; after a few misses say so.
    let misses = 0;
    const retryLater = () => { if (++misses >= 2) setStalled(true); };
    void load(true).catch(retryLater);
    // Poll gently and never from a hidden tab: the public devnet RPC rate-limits per IP.
    const id = setInterval(() => { if (!document.hidden) void refresh().catch(retryLater); }, 15000);
    return () => clearInterval(id);
  }, [load, refresh]);

  return { ...state, stalled, refresh };
}

export function useAirlockActions() {
  const { publicKey } = useWallet();
  const { connection } = useConnection();
  const send = useSendTx();

  const need = () => {
    if (!publicKey) throw new Error("Wallet not connected");
    return publicKey;
  };

  return {
    async initVault(floorSecs: number, maxSecs: number) {
      const owner = need();
      const vault = vaultPda(PROGRAM_ID, owner);
      return send([
        ixInitVault(PROGRAM_ID, owner, { floorSecs, maxSecs, agent: AGENT_PUBKEY, guard: GUARD_PUBKEY }),
        ixCreateAtaIdempotent(owner, vault, USDC_MINT),
      ]);
    },
    async refuel(amount: number) {
      const owner = need();
      const vault = vaultPda(PROGRAM_ID, owner);
      return send([
        ixCreateAtaIdempotent(owner, vault, USDC_MINT),
        ixTransferChecked({ source: ata(owner, USDC_MINT), mint: USDC_MINT, dest: ata(vault, USDC_MINT), owner, amount: BigInt(Math.round(amount * 1e6)), decimals: 6 }),
      ]);
    },
    /** One signature: top up the vault from the wallet (only what the vault lacks), then start the held transfer.
     *  Both run in one transaction, so either the money is held or nothing moved. */
    async takeOff(recipient: PublicKey, amount: number, kind: 0 | 1) {
      const owner = need();
      const vaultAddress = vaultPda(PROGRAM_ID, owner);
      const vaultAta = ata(vaultAddress, USDC_MINT);
      const [info, inVault] = await Promise.all([
        connection.getAccountInfo(vaultAddress, "confirmed"),
        connection.getTokenAccountBalance(vaultAta, "confirmed").then((r) => BigInt(r.value.amount)).catch(() => 0n),
      ]);
      if (!info) throw new Error("No hangar yet");
      const v = decodeVault(info.data);
      const units = BigInt(Math.round(amount * 1e6));
      const topUp = units > inVault ? units - inVault : 0n;
      const { ix, pending } = ixCreatePending(PROGRAM_ID, { owner, mint: USDC_MINT, recipient, amount: units, kind, nonce: v.nextNonce });
      const sig = await send([
        ...(topUp > 0n ? [
          ixCreateAtaIdempotent(owner, vaultAddress, USDC_MINT),
          ixTransferChecked({ source: ata(owner, USDC_MINT), mint: USDC_MINT, dest: vaultAta, owner, amount: topUp, decimals: 6 }),
        ] : []),
        ix,
      ]);
      return { sig, pending: pending.toBase58() };
    },
    async turnBack(f: FlightDto) {
      const owner = need();
      return send([ixRefund(PROGRAM_ID, { signer: owner, vault: new PublicKey(f.vault), owner, pending: new PublicKey(f.pending), mint: new PublicKey(f.mint) })]);
    },
    async revokeAgent() {
      return send([ixOwnerOnly(PROGRAM_ID, "revokeAgent", need())]);
    },
    async revokeGuard() {
      return send([ixOwnerOnly(PROGRAM_ID, "revokeGuard", need())]);
    },
  };
}
