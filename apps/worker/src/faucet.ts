// Test-cluster faucet: airdrop SOL (localnet/devnet, best effort) and mint 100 test USDC with CRANK as mint authority.
// If the test mint does not exist on the cluster, it is created from keys/test-mint.json (6 decimals, CRANK authority).

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";
import { ata, ixCreateAtaIdempotent, TOKEN_PROGRAM_ID } from "@airlock/shared";
import { CLUSTER, CRANK, IS_TEST, USDC_MINT } from "./env.js";
import { conn, confirmSig, sendTx } from "./chain.js";
import { kv } from "./db.js";

const TOKEN = new PublicKey(TOKEN_PROGRAM_ID);
const GAS_LAMPORTS = 0.03 * LAMPORTS_PER_SOL;
const gasGiven = { has: (a: string) => !!kv.get(`gas:${a}`), add: (a: string) => kv.set(`gas:${a}`, "1") };

function loadMintKeypair(): Keypair | null {
  const p = (process.env.TEST_MINT_KEYPAIR_PATH ?? "").trim() || resolve(process.cwd(), "../../keys/test-mint.json");
  if (!existsSync(p)) return null;
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(p, "utf8"))));
}

function ixMintTo(mint: PublicKey, dest: PublicKey, authority: PublicKey, amount: bigint) {
  const d = Buffer.alloc(9);
  d[0] = 7;
  d.writeBigUInt64LE(amount, 1);
  return new TransactionInstruction({
    programId: TOKEN,
    keys: [{ pubkey: mint, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false }],
    data: d,
  });
}

async function airdrop(pk: PublicKey, sol: number): Promise<boolean> {
  try {
    const sig = await conn.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
    await confirmSig(sig, 12);
    return true;
  } catch { return false; }
}

/** Mint authority (bytes 4..36 when COption tag at 0..4 == 1). */
function mintAuthority(data: Buffer): string | null {
  if (data.length < 82 || data.readUInt32LE(0) !== 1) return null;
  return new PublicKey(data.subarray(4, 36)).toBase58();
}

export async function ensureTestMint(): Promise<void> {
  if (!CRANK) throw new Error("no CRANK keypair (keys/crank.json) — faucet unavailable");
  const info = await conn.getAccountInfo(USDC_MINT, "confirmed");
  if (info) {
    const auth = mintAuthority(info.data);
    if (auth !== CRANK.publicKey.toBase58()) throw new Error(`test mint exists but its mint authority is ${auth ?? "none"}, not CRANK`);
    return;
  }
  const mintKp = loadMintKeypair();
  if (!mintKp || !mintKp.publicKey.equals(USDC_MINT)) throw new Error("test mint missing on this cluster and keys/test-mint.json does not match USDC_MINT");
  const rent = await conn.getMinimumBalanceForRentExemption(82);
  const init = new TransactionInstruction({
    programId: TOKEN,
    keys: [{ pubkey: USDC_MINT, isSigner: false, isWritable: true }],
    // InitializeMint2: tag 20, decimals 6, mint authority, freeze authority = None
    data: Buffer.concat([Buffer.from([20, 6]), CRANK.publicKey.toBuffer(), Buffer.from([0])]),
  });
  try {
    await sendTx([SystemProgram.createAccount({ fromPubkey: CRANK.publicKey, newAccountPubkey: USDC_MINT, lamports: rent, space: 82, programId: TOKEN }), init], [CRANK, mintKp]);
  } catch (e) {
    // someone else may have created it at the same moment
    const again = await conn.getAccountInfo(USDC_MINT, "confirmed");
    if (!again || mintAuthority(again.data) !== CRANK.publicKey.toBase58()) throw e;
  }
}

/** `usdc: false` = the wallet got SOL for fees, but test USDC could not be minted here. */
export async function faucet(owner: PublicKey, usdc = 100): Promise<{ ok: boolean; sig?: string; sol?: boolean; usdc?: boolean }> {
  if (!IS_TEST) throw new Error("faucet is only available on test clusters");
  if (!CRANK) throw new Error("no CRANK keypair (keys/crank.json) — faucet unavailable");
  // the crank pays fees and rent; top it up on localnet
  if (CLUSTER === "localnet" && (await conn.getBalance(CRANK.publicKey, "confirmed")) < 0.5 * LAMPORTS_PER_SOL) await airdrop(CRANK.publicKey, 5);
  const bal = await conn.getBalance(owner, "confirmed");
  let sol = bal < 0.5 * LAMPORTS_PER_SOL ? await airdrop(owner, CLUSTER === "localnet" ? 2 : 1) : true;
  // devnet airdrops are rate-limited most of the time: the crank gives a fresh test wallet enough SOL for
  // fees and rent (vault + token accounts), once per address per process
  const gas: TransactionInstruction[] = [];
  if (!sol && CLUSTER === "devnet" && bal < GAS_LAMPORTS && !gasGiven.has(owner.toBase58())) {
    gas.push(SystemProgram.transfer({ fromPubkey: CRANK.publicKey, toPubkey: owner, lamports: GAS_LAMPORTS }));
    sol = true;
  }
  // test USDC is an extra: without SOL a new wallet cannot even create its account, so the SOL goes out regardless
  let mint = true;
  try { await ensureTestMint(); } catch (e) {
    if (!gas.length) throw e;
    mint = false;
    console.error(`[faucet] ${owner.toBase58()} gets SOL only: ${String((e as Error).message ?? e).slice(0, 200)}`);
  }
  const sig = await sendTx([
    ...gas,
    ...(mint ? [
      ixCreateAtaIdempotent(CRANK.publicKey, owner, USDC_MINT),
      ixMintTo(USDC_MINT, ata(owner, USDC_MINT), CRANK.publicKey, BigInt(Math.round(usdc * 1e6))),
    ] : []),
  ], [CRANK]);
  // only once the SOL has actually landed: a failed send (e.g. the crank ran dry) must not lock the wallet out
  if (gas.length) gasGiven.add(owner.toBase58());
  return { ok: true, sig, sol, usdc: mint };
}
