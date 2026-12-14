// Integration tests against a local validator (scripts/local-validator.sh) with the devnet build.
// run: node --test chain/tests/airlock.test.mjs   (RPC_URL defaults to http://127.0.0.1:8899)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL,
} from "@solana/web3.js";
import {
  vaultPda, ata, decodePending, decodeVault, ixInitVault, ixCreatePending, ixWindow, ixRefund, ixRelease,
  ixOwnerOnly, ixCreateAtaIdempotent, ixTransferChecked, ixsWrapSol, AIRLOCK_ERRORS, TOKEN_PROGRAM_ID, NATIVE_MINT,
} from "@airlock/shared";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const PROGRAM = new PublicKey("toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3");
const TOKEN = new PublicKey(TOKEN_PROGRAM_ID);
const conn = new Connection(RPC, "confirmed");
const load = (n) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(new URL(`../../keys/${n}.json`, import.meta.url)))));

const mintKp = load("test-mint");
const agent = Keypair.generate();
const guard = Keypair.generate();
// real crank key when present (it is the test-mint authority the worker faucet uses)
const crank = (() => { try { return load("crank"); } catch { return Keypair.generate(); } })();
const stranger = Keypair.generate();
const EVID = new Uint8Array(32).fill(7);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function airdrop(pk, sol = 5) {
  const sig = await conn.requestAirdrop(pk, sol * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, "confirmed");
}
async function send(ixs, signers) {
  try {
    return await sendAndConfirmTransaction(conn, new Transaction().add(...ixs), signers, { commitment: "confirmed" });
  } catch (e) {
    if (e.getLogs) { try { e.logs = await e.getLogs(conn); } catch {} }
    if (process.env.DEBUG_TX) console.error((e.logs ?? []).join("\n"));
    throw e;
  }
}
async function expectErr(p, name) {
  try { await p; } catch (e) {
    const logs = (e.logs ?? e.transactionLogs ?? []).join("\n") + String(e.message);
    const code = /custom program error: 0x([0-9a-f]+)/i.exec(logs);
    const got = code ? AIRLOCK_ERRORS[parseInt(code[1], 16)] ?? `0x${code[1]}` : logs.match(/Error Code: (\w+)/)?.[1] ?? logs.slice(0, 300);
    assert.equal(got, name);
    return;
  }
  assert.fail(`expected ${name}`);
}

const TOKEN_2022 = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const WSOL = new PublicKey(NATIVE_MINT);

/** a brand-new mint (any decimals, either token program) with `payer` as authority */
async function newMint(payer, decimals, program = TOKEN) {
  const kp = Keypair.generate();
  const rent = await conn.getMinimumBalanceForRentExemption(82);
  const init = new TransactionInstruction({
    programId: program,
    keys: [{ pubkey: kp.publicKey, isSigner: false, isWritable: true }],
    data: Buffer.concat([Buffer.from([20, decimals]), payer.publicKey.toBuffer(), Buffer.from([0])]),
  });
  await send([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: kp.publicKey, lamports: rent, space: 82, programId: program }), init], [payer, kp]);
  return kp.publicKey;
}

async function createMintIfNeeded(payer) {
  if (await conn.getAccountInfo(mintKp.publicKey)) return;
  const rent = await conn.getMinimumBalanceForRentExemption(82);
  const init = new TransactionInstruction({
    programId: TOKEN,
    keys: [{ pubkey: mintKp.publicKey, isSigner: false, isWritable: true }],
    // InitializeMint2: tag 20, decimals, mint authority, freeze authority option = None
    data: Buffer.concat([Buffer.from([20, 6]), payer.publicKey.toBuffer(), Buffer.from([0])]),
  });
  await send([SystemProgram.createAccount({ fromPubkey: payer.publicKey, newAccountPubkey: mintKp.publicKey, lamports: rent, space: 82, programId: TOKEN }), init], [payer, mintKp]);
}
function ixMintTo(mint, dest, authority, amount) {
  const d = Buffer.alloc(9); d[0] = 7; d.writeBigUInt64LE(BigInt(amount), 1);
  return new TransactionInstruction({ programId: TOKEN, keys: [
    { pubkey: mint, isSigner: false, isWritable: true }, { pubkey: dest, isSigner: false, isWritable: true }, { pubkey: authority, isSigner: true, isWritable: false },
  ], data: d });
}

/** fresh owner with a vault holding `usd` test-USDC */
async function makeOwner(floor, max, usd = 100) {
  const owner = Keypair.generate();
  await airdrop(owner.publicKey);
  const mint = mintKp.publicKey;
  const vault = vaultPda(PROGRAM, owner.publicKey);
  await send([
    ixInitVault(PROGRAM, owner.publicKey, { floorSecs: floor, maxSecs: max, agent: agent.publicKey, guard: guard.publicKey }),
    ixCreateAtaIdempotent(owner.publicKey, owner.publicKey, mint),
    ixCreateAtaIdempotent(owner.publicKey, vault, mint),
  ], [owner]);
  await send([ixMintTo(mint, ata(owner.publicKey, mint), payer.publicKey, usd * 1e6)], [payer]);
  await send([ixTransferChecked({ source: ata(owner.publicKey, mint), mint, dest: ata(vault, mint), owner: owner.publicKey, amount: BigInt(usd * 1e6), decimals: 6 })], [owner]);
  return { owner, vault, mint };
}
async function pendingOf(o, recipient, amount, kind = 0, decimals = 6) {
  const v = decodeVault((await conn.getAccountInfo(o.vault)).data);
  const { ix, pending } = ixCreatePending(PROGRAM, { owner: o.owner.publicKey, mint: o.mint, recipient, amount: BigInt(Math.round(amount * 10 ** decimals)), kind, nonce: v.nextNonce });
  await send([ix], [o.owner]);
  return pending;
}
const release = (o, p, recipient, mint = o.mint) => send([
  ...(mint.equals(WSOL) ? [] : [ixCreateAtaIdempotent(crank.publicKey, recipient, mint)]),
  ixRelease(PROGRAM, { cranker: crank.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, recipient, mint }),
], [crank]);
const bal = async (pk) => Number((await conn.getTokenAccountBalance(pk)).value.amount) / 1e6;
const readPending = async (pk) => decodePending((await conn.getAccountInfo(pk)).data);

let payer;
before(async () => {
  // the crank key is also the test-mint authority, so the worker's /dev/faucet can mint after tests ran
  payer = crank;
  await airdrop(payer.publicKey, 20);
  await Promise.all([airdrop(agent.publicKey), airdrop(guard.publicKey), airdrop(crank.publicKey)]);
  await createMintIfNeeded(payer);
});

test("init_vault rejects floor > max", async () => {
  const o = Keypair.generate();
  await airdrop(o.publicKey);
  await expectErr(send([ixInitVault(PROGRAM, o.publicKey, { floorSecs: 100, maxSecs: 10, agent: agent.publicKey, guard: guard.publicKey })], [o]), "BadSettings");
});

test("happy path: create → shorten to floor → release to recipient", async () => {
  const o = await makeOwner(2, 600);
  const p = await pendingOf(o, stranger.publicKey, 3);
  const acc = await readPending(p);
  assert.equal(acc.releaseTs, acc.maxTs);
  assert.equal(await bal(ata(o.vault, o.mint)), 97);
  // below floor → BadTs (invariant I3)
  await expectErr(send([ixWindow(PROGRAM, "shorten", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs - 1, evidenceHash: EVID })], [agent]), "BadTs");
  // no evidence → NoEvidence
  await expectErr(send([ixWindow(PROGRAM, "shorten", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs, evidenceHash: new Uint8Array(32) })], [agent]), "NoEvidence");
  // stranger cannot shorten
  await airdrop(stranger.publicKey, 1);
  await expectErr(send([ixWindow(PROGRAM, "shorten", { agent: stranger.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs, evidenceHash: EVID })], [stranger]), "Unauthorized");
  await send([ixWindow(PROGRAM, "shorten", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs, evidenceHash: EVID })], [agent]);
  assert.equal((await readPending(p)).releaseTs, acc.floorTs);
  // extend beyond max → BadTs
  await expectErr(send([ixWindow(PROGRAM, "extend", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.maxTs + 1, evidenceHash: EVID })], [agent]), "BadTs");
  await sleep(3500);
  await release(o, p, stranger.publicKey);
  assert.equal(await bal(ata(stranger.publicKey, o.mint)), 3);
  assert.equal(await conn.getAccountInfo(p), null, "pending closed");
});

test("release before release_ts → TooEarly", async () => {
  const o = await makeOwner(0, 600);
  const p = await pendingOf(o, stranger.publicKey, 1);
  await expectErr(release(o, p, stranger.publicKey), "TooEarly");
});

test("agent refund: only for a person, only back to the vault", async () => {
  const o = await makeOwner(0, 600);
  const biz = await pendingOf(o, stranger.publicKey, 2, 1);
  await expectErr(send([ixRefund(PROGRAM, { signer: agent.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: biz, mint: o.mint, evidenceHash: EVID })], [agent]), "NotAPerson");
  const person = await pendingOf(o, stranger.publicKey, 5, 0);
  await send([ixRefund(PROGRAM, { signer: agent.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: person, mint: o.mint, evidenceHash: EVID })], [agent]);
  assert.equal(await bal(ata(o.vault, o.mint)), 98, "100 − 2 (still pending) − 5 + 5");
});

test("guard (Telegram cancel) can refund on owner's behalf; random signer cannot", async () => {
  const o = await makeOwner(0, 600);
  const p = await pendingOf(o, stranger.publicKey, 4, 1);
  await expectErr(send([ixRefund(PROGRAM, { signer: stranger.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: o.mint })], [stranger]), "Unauthorized");
  await send([ixRefund(PROGRAM, { signer: guard.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: o.mint })], [guard]);
  assert.equal(await bal(ata(o.vault, o.mint)), 100);
});

test("withdrawal to yourself cannot be shortened", async () => {
  const o = await makeOwner(0, 600);
  const p = await pendingOf(o, o.owner.publicKey, 1);
  const acc = await readPending(p);
  assert.equal(acc.isSelf, true);
  await expectErr(send([ixWindow(PROGRAM, "shorten", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs, evidenceHash: EVID })], [agent]), "SelfWithdrawal");
  await expectErr(send([ixRefund(PROGRAM, { signer: agent.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: o.mint, evidenceHash: EVID })], [agent]), "SelfWithdrawal");
});

test("revoke_agent takes effect immediately", async () => {
  const o = await makeOwner(0, 600);
  const p = await pendingOf(o, stranger.publicKey, 1);
  await send([ixOwnerOnly(PROGRAM, "revokeAgent", o.owner.publicKey)], [o.owner]);
  const acc = await readPending(p);
  await expectErr(send([ixWindow(PROGRAM, "shorten", { agent: agent.publicKey, vault: o.vault, pending: p, newTs: acc.floorTs + 1, evidenceHash: EVID })], [agent]), "Unauthorized");
  // owner can still cancel
  await send([ixRefund(PROGRAM, { signer: o.owner.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: o.mint })], [o.owner]);
});

test("after release_ts the agent can do nothing (I5)", async () => {
  const o = await makeOwner(1, 2);
  const p = await pendingOf(o, stranger.publicKey, 1);
  await sleep(3500);
  await expectErr(send([ixRefund(PROGRAM, { signer: agent.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: o.mint, evidenceHash: EVID })], [agent]), "WindowClosed");
});

/** fresh owner whose vault holds `sol` SOL as wSOL */
async function makeSolOwner(floor, max, sol) {
  const owner = Keypair.generate();
  await airdrop(owner.publicKey);
  const vault = vaultPda(PROGRAM, owner.publicKey);
  await send([
    ixInitVault(PROGRAM, owner.publicKey, { floorSecs: floor, maxSecs: max, agent: agent.publicKey, guard: guard.publicKey }),
    ...ixsWrapSol(owner.publicKey, vault, BigInt(Math.round(sol * LAMPORTS_PER_SOL))),
  ], [owner]);
  return { owner, vault, mint: WSOL };
}

test("SOL: the recipient gets plain SOL in the wallet, the owner gets the rent back", async () => {
  const o = await makeSolOwner(0, 2, 1);
  const r = Keypair.generate().publicKey; // a brand-new wallet with no lamports at all
  const p = await pendingOf(o, r, 0.25, 0, 9);
  assert.equal(Number((await conn.getTokenAccountBalance(ata(o.vault, WSOL))).value.amount), 0.75 * LAMPORTS_PER_SOL);
  const ownerBefore = await conn.getBalance(o.owner.publicKey);
  await sleep(3500);
  await release(o, p, r);
  assert.equal(await conn.getBalance(r), 0.25 * LAMPORTS_PER_SOL);
  assert.equal(await conn.getAccountInfo(ata(r, WSOL)), null, "no wSOL account was created for the recipient");
  assert.ok((await conn.getBalance(o.owner.publicKey)) > ownerBefore, "escrow and pending rent went back to the owner");
  assert.equal(await conn.getAccountInfo(p), null);
});

test("SOL: a cancel returns it to the vault as wSOL", async () => {
  const o = await makeSolOwner(0, 600, 1);
  const p = await pendingOf(o, stranger.publicKey, 0.4, 0, 9);
  await send([ixRefund(PROGRAM, { signer: o.owner.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, mint: WSOL })], [o.owner]);
  assert.equal(Number((await conn.getTokenAccountBalance(ata(o.vault, WSOL))).value.amount), LAMPORTS_PER_SOL);
});

test("SOL: a send below the rent-exempt minimum is refused (it could never land)", async () => {
  const o = await makeSolOwner(0, 600, 0.01);
  await expectErr(pendingOf(o, Keypair.generate().publicKey, 0.0001, 0, 9), "AmountTooSmall");
});

test("any classic SPL token works, whatever its decimals", async () => {
  const mint = await newMint(payer, 9);
  const owner = Keypair.generate();
  await airdrop(owner.publicKey);
  const vault = vaultPda(PROGRAM, owner.publicKey);
  await send([ixInitVault(PROGRAM, owner.publicKey, { floorSecs: 0, maxSecs: 2, agent: agent.publicKey, guard: guard.publicKey }), ixCreateAtaIdempotent(owner.publicKey, vault, mint)], [owner]);
  await send([ixMintTo(mint, ata(vault, mint), payer.publicKey, 5n * 10n ** 9n)], [payer]);
  const o = { owner, vault, mint };
  const r = Keypair.generate().publicKey;
  const p = await pendingOf(o, r, 1.5, 0, 9);
  await sleep(3500);
  await release(o, p, r);
  assert.equal((await conn.getTokenAccountBalance(ata(r, mint))).value.amount, String(1.5e9));
});

test("release refuses a token account that is not the recipient's ATA", async () => {
  const o = await makeOwner(0, 2);
  const p = await pendingOf(o, stranger.publicKey, 1);
  await sleep(3500);
  const ix = ixRelease(PROGRAM, { cranker: crank.publicKey, vault: o.vault, owner: o.owner.publicKey, pending: p, recipient: stranger.publicKey, mint: o.mint });
  ix.keys[7] = { pubkey: ata(crank.publicKey, o.mint), isSigner: false, isWritable: true };
  await send([ixCreateAtaIdempotent(crank.publicKey, crank.publicKey, o.mint)], [crank]);
  await expectErr(send([ix], [crank]), "BadRecipientAccount");
});

test("Token-2022 mints are refused", async () => {
  const mint = await newMint(payer, 6, TOKEN_2022);
  const owner = Keypair.generate();
  await airdrop(owner.publicKey);
  const vault = vaultPda(PROGRAM, owner.publicKey);
  // a real Token-2022 vault account with tokens in it, so only the program's own rule can refuse the send
  const ata22 = (o) => ata(o, mint, TOKEN_2022);
  const createAta22 = ixCreateAtaIdempotent(owner.publicKey, vault, mint);
  createAta22.keys[1] = { pubkey: ata22(vault), isSigner: false, isWritable: true };
  createAta22.keys[5] = { pubkey: TOKEN_2022, isSigner: false, isWritable: false };
  const mintTo = ixMintTo(mint, ata22(vault), payer.publicKey, 10);
  mintTo.programId = TOKEN_2022;
  await send([ixInitVault(PROGRAM, owner.publicKey, { floorSecs: 0, maxSecs: 60, agent: agent.publicKey, guard: guard.publicKey }), createAta22], [owner]);
  await send([mintTo], [payer]);
  const { ix, pending } = ixCreatePending(PROGRAM, { owner: owner.publicKey, mint, recipient: stranger.publicKey, amount: 1n, kind: 0, nonce: 0n });
  ix.keys[3] = { pubkey: ata22(vault), isSigner: false, isWritable: true };
  ix.keys[6] = { pubkey: ata22(pending), isSigner: false, isWritable: true };
  ix.keys[7] = { pubkey: TOKEN_2022, isSigner: false, isWritable: false };
  await expectErr(send([ix], [owner]), "UnsupportedToken");
});
