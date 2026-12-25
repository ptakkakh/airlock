"use client";

import { useCallback, useEffect, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, SystemProgram, Transaction, type ParsedAccountData, type ParsedInstruction, type TransactionInstruction } from "@solana/web3.js";
import {
  ata, decodePending, decodeVault, fromUnits, isNativeMint, ixCreateAtaIdempotent, ixCreatePending, ixInitVault, ixOpenLane, ixOwnerOnly, ixRefund,
  ixsWrapSol, ixTransferChecked, lanePda, tokenInfo, toHex, toUnits, vaultPda, AIRLOCK_ERRORS, NATIVE_MINT, PENDING_FILTER, TOKEN_PROGRAM_ID,
  type FlightDto, type PendingAccount, type TokenInfo, type VaultAccount,
} from "@airlock/shared";
import { CLUSTER, DEFAULT_MINT, PROGRAM_ID, TOKENS } from "./config";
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
  if (/insufficient (lamports|SOL)|insufficient funds for (fee|rent)|may not be used to pay transaction fees|no record of a prior credit/i.test(s)) return "insufficientSol";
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
  UnsupportedToken: "UnsupportedToken", BadRecipient: "BadRecipient", WindowClosed: "WindowClosed",
  SelfWithdrawal: "SelfWithdrawal", BadTs: "BadTs", NoEvidence: "NoEvidence", Unauthorized: "Unauthorized",
  NotAPerson: "NotAPerson", TooEarly: "TooEarly", Overflow: "Overflow", AmountTooSmall: "AmountTooSmall",
  BadRecipientAccount: "BadRecipientAccount",
} satisfies Record<string, Key>;

// ---------------------------------------------------------------- tokens

const TOKEN = new PublicKey(TOKEN_PROGRAM_ID);
/** SOL kept back in the wallet for network fees and the rent of a new transfer's accounts. */
export const SOL_RESERVE = 0.01;
/** The smallest SOL send the program accepts (a brand-new recipient must end up rent-exempt). */
export const MIN_SOL_SEND = 0.001;

const tokenCache = new Map<string, TokenInfo>(TOKENS.map((t) => [t.mint, t]));
const prices = new Map<string, number | null>();
let pricedAt = 0;

/** Name and decimals of a mint as far as this page knows them (a short address until the worker names it). */
export const tokenFor = (mint: string): TokenInfo => tokenCache.get(mint) ?? tokenInfo(CLUSTER, mint);

/** Ask the worker for names (tokens nobody listed) and USD prices; quietly keep what we have when it is offline. */
async function quoteTokens(mints: string[]) {
  const stale = Date.now() - pricedAt > 5 * 60_000;
  const need = mints.filter((m) => stale || !prices.has(m));
  if (!need.length) return;
  try {
    for (const q of await api.tokens(need)) {
      const known = tokenCache.get(q.mint);
      // the chain is the authority on decimals; the worker may have named the token
      tokenCache.set(q.mint, { ...q, decimals: known?.decimals ?? q.decimals, ...(TOKENS.some((t) => t.mint === q.mint) ? known : {}) });
      prices.set(q.mint, q.priceUsd);
    }
    if (stale) pricedAt = Date.now();
  } catch { /* worker offline: names stay short addresses, no prices */ }
}

/** Read decimals of mints this page has never seen (e.g. a send of a token the wallet no longer holds). */
async function learnMints(conn: Connection, mints: string[]) {
  const unknown = [...new Set(mints)].filter((m) => !tokenCache.has(m));
  if (!unknown.length) return;
  const infos = await conn.getMultipleParsedAccounts(unknown.map((m) => new PublicKey(m)), { commitment: "confirmed" }).catch(() => null);
  infos?.value.forEach((info, i) => {
    const d = (info?.data as ParsedAccountData | undefined)?.parsed?.info?.decimals;
    if (typeof d === "number") tokenCache.set(unknown[i]!, tokenInfo(CLUSTER, unknown[i]!, d));
  });
}

export function flightFromPending(pending: string, p: PendingAccount): FlightDto {
  const t = tokenFor(p.mint.toBase58());
  return {
    pending, vault: p.vault.toBase58(), owner: p.owner.toBase58(), recipient: p.recipientOwner.toBase58(),
    mint: p.mint.toBase58(), symbol: t.symbol, decimals: t.decimals, amount: fromUnits(p.amount, t.decimals), nonce: Number(p.nonce),
    createdTs: p.createdTs, floorTs: p.floorTs, maxTs: p.maxTs, releaseTs: p.releaseTs, isSelf: p.isSelf, kind: p.kind, fromLane: p.fromLane, status: "in_air",
    decision: null, evidenceHash: p.evidenceHash.some((b) => b) ? toHex(p.evidenceHash) : null,
    card: null, label: null, lastTx: null, updatedAt: p.createdTs,
  };
}

/** Read a pending account straight from the chain (when the worker is offline). */
export async function chainFlight(conn: Connection, pending: string): Promise<FlightDto | null> {
  const info = await conn.getAccountInfo(new PublicKey(pending)).catch(() => null);
  if (!info) return null;
  const p = decodePending(info.data);
  await learnMints(conn, [p.mint.toBase58()]);
  return flightFromPending(pending, p);
}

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

/** A plain wallet transfer that did not go through Airlock: shown, never protected. */
export interface WalletTransfer { sig: string; ts: number; amount: number; symbol: string; decimals: number; counterparty: string | null; airlock: boolean }

// Parsed transactions never change: read each one once (public RPCs rate-limit hard).
const seen = new Map<string, WalletTransfer | null>();

/** Recent SOL and token transfers of the wallet that don't touch the Airlock program. Swaps and other
 *  transactions that move more than one asset are not transfers and are left out. */
export async function walletTransfers(conn: Connection, owner: PublicKey, limit = 10): Promise<WalletTransfer[]> {
  // the wallet address sees SOL and outgoing tokens; incoming tokens only touch the token account
  const watched = [owner, ata(owner, new PublicKey(DEFAULT_MINT))];
  const lists = await Promise.all(watched.map((a) => conn.getSignaturesForAddress(a, { limit }, "confirmed").catch(() => [])));
  const byTime = new Map(lists.flat().filter((s) => !s.err).map((s) => [s.signature, s]));
  const sigs = [...byTime.values()].sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0)).slice(0, limit);
  const fresh = sigs.filter((s) => !seen.has(s.signature));
  const txs = fresh.length ? await conn.getParsedTransactions(fresh.map((s) => s.signature), { commitment: "confirmed", maxSupportedTransactionVersion: 0 }) : [];
  const me = owner.toBase58(), program = PROGRAM_ID.toBase58();
  const vault = vaultPda(PROGRAM_ID, owner).toBase58();
  const vaultWsol = ata(new PublicKey(vault), new PublicKey(NATIVE_MINT)).toBase58();
  await learnMints(conn, txs.flatMap((tx) => (tx?.meta?.postTokenBalances ?? []).map((b) => b.mint)));
  txs.forEach((tx, i) => {
    const sig = fresh[i]!.signature;
    if (!tx?.meta) return; // not cached: try again next time
    seen.set(sig, null);
    const keys = tx.transaction.message.accountKeys.map((k) => k.pubkey.toBase58());
    if (keys.includes(program)) return; // Airlock's own sends are listed from the program
    const moves: Omit<WalletTransfer, "sig" | "ts">[] = [];
    // SOL: plain system transfers from or to this wallet
    let lamports = 0, solOther: string | null = null;
    for (const ix of tx.transaction.message.instructions) {
      const p = (ix as ParsedInstruction).parsed;
      if ((ix as ParsedInstruction).program !== "system" || p?.type !== "transfer") continue;
      if (p.info.source === me) { lamports -= p.info.lamports; solOther = p.info.destination; }
      else if (p.info.destination === me) { lamports += p.info.lamports; solOther = p.info.source; }
    }
    if (lamports) {
      const into = solOther === vaultWsol ? vault : solOther;
      moves.push({ amount: lamports / 1e9, symbol: "SOL", decimals: 9, counterparty: into, airlock: into === vault });
    }
    // tokens: the change of this wallet's balance per mint (wrapped SOL is SOL, counted above)
    const mints = new Set([...(tx.meta.preTokenBalances ?? []), ...(tx.meta.postTokenBalances ?? [])].map((b) => b.mint).filter((m) => m !== NATIVE_MINT));
    for (const mint of mints) {
      const bal = (list: typeof tx.meta.preTokenBalances) => (list ?? []).filter((b) => b.mint === mint);
      const mine = (list: typeof tx.meta.preTokenBalances) => BigInt(bal(list).find((b) => b.owner === me)?.uiTokenAmount.amount ?? 0);
      const raw = mine(tx.meta.postTokenBalances) - mine(tx.meta.preTokenBalances);
      if (!raw) continue;
      const decimals = bal(tx.meta.postTokenBalances)[0]?.uiTokenAmount.decimals ?? bal(tx.meta.preTokenBalances)[0]?.uiTokenAmount.decimals ?? 0;
      const other = bal(raw < 0n ? tx.meta.postTokenBalances : tx.meta.preTokenBalances).find((b) => b.owner && b.owner !== me)?.owner
        ?? bal(tx.meta.postTokenBalances).find((b) => b.owner && b.owner !== me)?.owner ?? null;
      // A plain transfer to or from your own Airlock account is a move between your accounts, not a payment.
      moves.push({ amount: Number(raw) / 10 ** decimals, symbol: tokenFor(mint).symbol, decimals, counterparty: other, airlock: other === vault });
    }
    if (moves.length === 1) seen.set(sig, { sig, ts: tx.blockTime ?? 0, ...moves[0]! });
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

/** A token with what the wallet holds and what came back to Airlock. */
export interface Asset extends TokenInfo {
  wallet: number;
  /** in the Airlock vault (cancelled or returned sends), ready to send again or move to the wallet */
  vault: number;
  priceUsd: number | null;
}

/** What can go into a new send: SOL keeps a little back for fees. */
export const spendable = (a: Asset) => (isNativeMint(a.mint) ? Math.max(0, a.wallet - SOL_RESERVE) : a.wallet);

export interface HangarState {
  loading: boolean;
  vault: VaultAccount | null;
  vaultAddress: PublicKey | null;
  /** listed tokens first (even at zero), then anything else the wallet or vault holds */
  assets: Asset[];
  flights: FlightDto[];
  workerOnline: boolean;
  /** The first read keeps failing (e.g. the RPC rate-limits): show it instead of loading forever. */
  stalled: boolean;
  refresh: () => Promise<void>;
}

/** Balances of every classic SPL token account of `owner`, by mint (decimals learnt on the way). */
async function tokenBalances(conn: Connection, owner: PublicKey): Promise<Map<string, number>> {
  const r = await conn.getParsedTokenAccountsByOwner(owner, { programId: TOKEN }, "confirmed");
  const out = new Map<string, number>();
  for (const { account } of r.value) {
    const info = (account.data as ParsedAccountData).parsed?.info;
    const mint = info?.mint as string | undefined, amt = info?.tokenAmount;
    if (!mint || !amt) continue;
    if (!tokenCache.has(mint)) tokenCache.set(mint, tokenInfo(CLUSTER, mint, amt.decimals));
    out.set(mint, (out.get(mint) ?? 0) + Number(amt.amount) / 10 ** amt.decimals);
  }
  return out;
}

function toAssets(lamports: number, inWallet: Map<string, number>, inVault: Map<string, number>): Asset[] {
  inWallet.delete(NATIVE_MINT); // wrapped SOL in the wallet is not what a send spends; SOL is the lamports
  // NFTs (0 decimals) are not something to send through here
  const held = [...new Set([...inWallet.keys(), ...inVault.keys()])].filter((m) => (inWallet.get(m) || inVault.get(m)) && tokenFor(m).decimals > 0);
  const listed = TOKENS.filter((t) => !t.onlyWhenHeld || held.includes(t.mint)).map((t) => t.mint);
  const mints = [...listed, ...held.filter((m) => !listed.includes(m))];
  return mints.map((mint) => ({
    ...tokenFor(mint),
    wallet: isNativeMint(mint) ? lamports / 1e9 : inWallet.get(mint) ?? 0,
    vault: inVault.get(mint) ?? 0,
    priceUsd: prices.get(mint) ?? null,
  })).sort((a, b) => {
    const ia = TOKENS.findIndex((t) => t.mint === a.mint), ib = TOKENS.findIndex((t) => t.mint === b.mint);
    if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    return (b.wallet + b.vault) * (b.priceUsd ?? 0) - (a.wallet + a.vault) * (a.priceUsd ?? 0);
  });
}

/** Read flights straight from the chain (fallback when the tower/worker is offline). */
async function chainFlights(conn: ReturnType<typeof useConnection>["connection"], owner: PublicKey): Promise<FlightDto[]> {
  const accs = await conn.getProgramAccounts(PROGRAM_ID, {
    commitment: "confirmed",
    filters: [PENDING_FILTER, { memcmp: { offset: 8 + 32, bytes: owner.toBase58() } }],
  });
  const pendings = accs.map(({ pubkey, account }) => ({ pending: pubkey.toBase58(), p: decodePending(account.data) }));
  await learnMints(conn, pendings.map(({ p }) => p.mint.toBase58()));
  return pendings.map(({ pending, p }) => flightFromPending(pending, p));
}

type Connection = ReturnType<typeof useConnection>["connection"];

async function readHangar(connection: Connection, publicKey: PublicKey) {
  const vaultAddress = vaultPda(PROGRAM_ID, publicKey);
  const history = api.flights(publicKey.toBase58()).catch(() => null);
  const [info, lamports, inWallet, inVault] = await Promise.all([
    connection.getAccountInfo(vaultAddress, "confirmed"),
    connection.getBalance(publicKey, "confirmed"),
    tokenBalances(connection, publicKey),
    tokenBalances(connection, vaultAddress),
  ]);
  const vault = info ? decodeVault(info.data) : null;
  await quoteTokens([...new Set([...TOKENS.map((t) => t.mint), ...inWallet.keys(), ...inVault.keys()])]);
  // A new wallet can start onboarding without waiting for the history service.
  const records = vault ? await history : null;
  const flights = records ?? (vault ? await chainFlights(connection, publicKey).catch(() => []) : []);
  flights.sort((a, b) => b.createdTs - a.createdTs);
  return { loading: false, vault, vaultAddress, assets: toAssets(lamports, inWallet, inVault), flights, workerOnline: records !== null };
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
      loading: true, vault: null, vaultAddress: null, assets: [], flights: [], workerOnline: false,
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
      // token accounts of the vault are made by the first send of each token
      return send([ixInitVault(PROGRAM_ID, owner, { floorSecs, maxSecs, agent: AGENT_PUBKEY, guard: GUARD_PUBKEY })]);
    },
    /** One signature: move the money out of the wallet and start the held transfer, in one transaction, so either
     *  the money is held or nothing moved. A cancelled transfer goes straight back to the wallet: the money enters
     *  through the recipient's lane (see open_lane), which the program always returns to the owner's wallet.
     *  Only a send that needs money lying in Airlock, or an older program, goes through the vault.
     *  `amount` is the typed decimal string, converted exactly (no float rounding of e.g. 0.1 SOL). */
    async takeOff(recipient: PublicKey, amount: string, kind: 0 | 1, token: TokenInfo) {
      const owner = need();
      const mint = new PublicKey(token.mint);
      const native = isNativeMint(mint);
      const vaultAddress = vaultPda(PROGRAM_ID, owner);
      const vaultAta = ata(vaultAddress, mint);
      const units = toUnits(amount, token.decimals), toSelf = recipient.equals(owner);
      const held = (a: PublicKey) => connection.getTokenAccountBalance(a, "confirmed").then((r) => BigInt(r.value.amount)).catch(() => 0n);
      const [info, inVault, inWallet] = await Promise.all([
        connection.getAccountInfo(vaultAddress, "confirmed"),
        held(vaultAta),
        native ? connection.getBalance(owner, "confirmed").then((l) => BigInt(l) - toUnits(String(SOL_RESERVE), 9)) : held(ata(owner, mint)),
      ]);
      if (!info) throw new Error("No hangar yet");
      const v = decodeVault(info.data);
      if (v.laneNonce !== null && !toSelf && units <= inWallet) {
        const lane = lanePda(PROGRAM_ID, vaultAddress, recipient, kind);
        const { ix, pending } = ixOpenLane(PROGRAM_ID, { payer: owner, vault: vaultAddress, recipient, kind, mint, laneNonce: v.laneNonce });
        const sig = await send([
          ...(native ? [SystemProgram.transfer({ fromPubkey: owner, toPubkey: lane, lamports: units })] : [
            ixCreateAtaIdempotent(owner, lane, mint),
            ixTransferChecked({ source: ata(owner, mint), mint, dest: ata(lane, mint), owner, amount: units, decimals: token.decimals }),
            ixCreateAtaIdempotent(owner, recipient, mint),
          ]),
          ix,
        ]);
        return { sig, pending: pending.toBase58() };
      }
      const topUp = units > inVault ? units - inVault : 0n;
      const { ix, pending } = ixCreatePending(PROGRAM_ID, { owner, mint, recipient, amount: units, kind, nonce: v.nextNonce });
      const sig = await send([
        ...(topUp > 0n ? native
          // SOL: wrap exactly what is missing into the vault's wSOL account
          ? ixsWrapSol(owner, vaultAddress, topUp)
          : [
            ixCreateAtaIdempotent(owner, vaultAddress, mint),
            ixTransferChecked({ source: ata(owner, mint), mint, dest: vaultAta, owner, amount: topUp, decimals: token.decimals }),
          ] : []),
        // tokens are delivered into the recipient's token account: open it now, paid by the sender as before
        ...(native ? [] : [ixCreateAtaIdempotent(owner, recipient, mint)]),
        ix,
      ]);
      return { sig, pending: pending.toBase58() };
    },
    /** A plain wallet transfer to a trusted recipient: no wait and no way back. The caller decides who qualifies (sendRoute). */
    async sendNow(recipient: PublicKey, amount: string, token: TokenInfo) {
      const owner = need();
      if (recipient.equals(owner)) throw new Error("The recipient is this wallet");
      const mint = new PublicKey(token.mint), units = toUnits(amount, token.decimals);
      return send(isNativeMint(mint) ? [SystemProgram.transfer({ fromPubkey: owner, toPubkey: recipient, lamports: units })] : [
        ixCreateAtaIdempotent(owner, recipient, mint),
        ixTransferChecked({ source: ata(owner, mint), mint, dest: ata(recipient, mint), owner, amount: units, decimals: token.decimals }),
      ]);
    },
    async turnBack(f: FlightDto) {
      const owner = need();
      const pending = new PublicKey(f.pending), mint = new PublicKey(f.mint);
      // where the money and the rent go back to is written in the transfer's own account
      const info = await connection.getAccountInfo(pending, "confirmed");
      if (!info) throw new Error("WindowClosed"); // already delivered or returned
      const { fromLane, rentTo } = decodePending(info.data);
      return send([
        ...(fromLane && !isNativeMint(mint) ? [ixCreateAtaIdempotent(owner, owner, mint)] : []),
        ixRefund(PROGRAM_ID, { signer: owner, vault: new PublicKey(f.vault), owner, pending, mint, fromLane, rentTo }),
      ]);
    },
    async revokeAgent() {
      return send([ixOwnerOnly(PROGRAM_ID, "revokeAgent", need())]);
    },
    async revokeGuard() {
      return send([ixOwnerOnly(PROGRAM_ID, "revokeGuard", need())]);
    },
  };
}
