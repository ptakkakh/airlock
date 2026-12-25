// Integration tests against a local validator (scripts/local-validator.sh) with the devnet build.
// run: node --test chain/tests/airlock.test.mjs   (RPC_URL defaults to http://127.0.0.1:8899)
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction, sendAndConfirmTransaction, LAMPORTS_PER_SOL, SYSVAR_CLOCK_PUBKEY 
} from "@solana/web3.js";
import {
  vaultPda, ata, decodePending, decodeVault, ixInitVault, ixCreatePending, ixWindow, ixRefund, ixRelease,
  ixOwnerOnly, ixCreateAtaIdempotent, ixTransferChecked, ixsWrapSol, ixOpenLane, ixRescueLane, lanePda, AIRLOCK_ERRORS, TOKEN_PROGRAM_ID, NATIVE_MINT,
} from "@airlock/shared";

const RPC = process.env.RPC_URL ?? "http://127.0.0.1:8899";
const PROGRAM = new PublicKey("CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx");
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
/** wait for the network's own clock: a busy local validator drifts minutes away from this computer's */
async function untilChain(ts) {
  for (let i = 0; i < 120; i++) {
    const clock = await conn.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "processed");
    if (Number(clock.data.readBigInt64LE(32)) > ts) return;
    await sleep(500);
  }
  assert.fail("the network's clock did not get there within a minute");
}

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
  const o = await makeOwner(12, 600);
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
  await untilChain(acc.floorTs);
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

// ---------------------------------------------------------------- lanes: permanent addresses paid from any wallet

const sol = (from, to, lamports) => send([SystemProgram.transfer({ fromPubkey: from.publicKey, toPubkey: to, lamports })], [from]);
const lam = (pk) => conn.getBalance(pk, "confirmed");
const tokens = async (pk) => Number((await conn.getTokenAccountBalance(pk, "confirmed")).value.amount);
const vaultOf = async (o) => decodeVault((await conn.getAccountInfo(o.vault)).data);
/** a stranger pays the rent and opens the lane */
async function openLane(o, recipient, mint, { kind = 0, payer: by = stranger, withTokenAccount, tamper } = {}) {
  const { ix, pending } = ixOpenLane(PROGRAM, { payer: by.publicKey, vault: o.vault, recipient, kind, mint, laneNonce: (await vaultOf(o)).laneNonce, withTokenAccount });
  tamper?.(ix);
  if ((await lam(by.publicKey)) < 1e8) await airdrop(by.publicKey);
  await send([ix], [by]);
  return pending;
}
const closing = (p) => ({ fromLane: p.fromLane, rentTo: p.rentTo });

test("lane: SOL sent from any wallet becomes a held send and arrives in full; the rent goes back to who lent it", async () => {
  const o = await makeOwner(1, 4), recipient = Keypair.generate().publicKey, lane = lanePda(PROGRAM, o.vault, recipient);
  const other = Keypair.generate(); await airdrop(other.publicKey);
  await sol(other, lane, 123_456_789);
  if ((await lam(stranger.publicKey)) < 1e8) await airdrop(stranger.publicKey);
  const before = await lam(stranger.publicKey);
  const pending = await openLane(o, recipient, WSOL);
  const p = await readPending(pending);
  assert.ok(p.recipientOwner.equals(recipient)); assert.ok(p.owner.equals(o.owner.publicKey)); assert.ok(p.rentTo.equals(stranger.publicKey));
  assert.equal(p.fromLane, true); assert.equal(p.amount, 123_456_789n); assert.equal(p.releaseTs, p.maxTs); assert.equal(p.nonce, 2n ** 48n);
  assert.equal(await lam(lane), 0);
  await expectErr(send([ixRelease(PROGRAM, { cranker: crank.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, recipient, mint: WSOL, ...closing(p) })], [crank]), "TooEarly");
  await sleep(6000);
  // the rent cannot be sent to somebody else
  await expectErr(send([ixRelease(PROGRAM, { cranker: crank.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, recipient, mint: WSOL, rentTo: crank.publicKey })], [crank]), "Unauthorized");
  await send([ixRelease(PROGRAM, { cranker: crank.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, recipient, mint: WSOL, ...closing(p) })], [crank]);
  assert.equal(await lam(recipient), 123_456_789);
  assert.equal(before - (await lam(stranger.publicKey)), 5000, "only the network fee");
});

test("lane: a return goes straight to the owner's wallet, whoever triggers it", async () => {
  const o = await makeOwner(1, 60), recipient = Keypair.generate().publicKey, lane = lanePda(PROGRAM, o.vault, recipient);
  for (const [by, evidenceHash] of [[agent, EVID], [guard, undefined]]) {
    await sol(o.owner, lane, 50_000_000);
    const pending = await openLane(o, recipient, WSOL), p = await readPending(pending), before = await lam(o.owner.publicKey);
    const ix = (x = {}) => ixRefund(PROGRAM, { signer: by.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, mint: WSOL, evidenceHash, ...closing(p), ...x });
    const evil = ix(); evil.keys[6].pubkey = stranger.publicKey;
    await expectErr(send([evil], [by]), "BadRefundAccount");
    await expectErr(send([ixCreateAtaIdempotent(by.publicKey, o.vault, WSOL), ix({ fromLane: false })], [by]), "BadRefundAccount");
    await send([ix()], [by]);
    assert.equal((await lam(o.owner.publicKey)) - before, 50_000_000);
  }
  // tokens: back to the owner's token account
  const from = ata(o.owner.publicKey, o.mint);
  await send([ixCreateAtaIdempotent(payer.publicKey, o.owner.publicKey, o.mint), ixMintTo(o.mint, from, payer.publicKey, 30e6)], [payer]);
  const had = await tokens(from);
  await send([ixCreateAtaIdempotent(o.owner.publicKey, lane, o.mint), ixTransferChecked({ source: from, mint: o.mint, dest: ata(lane, o.mint), owner: o.owner.publicKey, amount: 30_000_000n, decimals: 6 })], [o.owner]);
  const pending = await openLane(o, recipient, o.mint), p = await readPending(pending);
  assert.equal(p.amount, 30_000_000n);
  await send([ixRefund(PROGRAM, { signer: o.owner.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, mint: o.mint, ...closing(p) })], [o.owner]);
  assert.equal(await tokens(from), had);
});

test("lane: nobody can point it at another recipient, and an empty one opens nothing", async () => {
  const o = await makeOwner(1, 60), recipient = Keypair.generate().publicKey, thief = Keypair.generate().publicKey, lane = lanePda(PROGRAM, o.vault, recipient);
  await expectErr(openLane(o, recipient, WSOL), "ZeroAmount");
  await sol(o.owner, lane, 20_000_000);
  const SEEDS = "0x7d6"; // Anchor ConstraintSeeds
  await expectErr(openLane(o, recipient, WSOL, { tamper: (ix) => { ix.keys[3].pubkey = thief; } }), SEEDS);
  await expectErr(openLane(o, recipient, WSOL, { tamper: (ix) => { ix.data[8] = 1; } }), SEEDS); // person → business would switch the agent's return off
  const attacker = await makeOwner(1, 60);
  await expectErr(openLane(attacker, recipient, WSOL, { tamper: (ix) => { ix.keys[4].pubkey = lane; } }), SEEDS);
  await expectErr(openLane(o, o.owner.publicKey, WSOL), "BadRecipient");
  assert.equal(await lam(lane), 20_000_000);
  const biz = lanePda(PROGRAM, o.vault, recipient, 1);
  await sol(o.owner, biz, 20_000_000);
  const pending = await openLane(o, recipient, WSOL, { kind: 1 }), p = await readPending(pending);
  assert.equal(p.kind, 1);
  await expectErr(send([ixRefund(PROGRAM, { signer: agent.publicKey, vault: o.vault, owner: o.owner.publicKey, pending, mint: WSOL, evidenceHash: EVID, ...closing(p) })], [agent]), "NotAPerson");
});

test("lane: sends from lanes and sends signed by the owner do not disturb each other", async () => {
  const o = await makeOwner(1, 60), recipient = Keypair.generate().publicKey, lane = lanePda(PROGRAM, o.vault, recipient);
  const nonces = [];
  for (let i = 0; i < 2; i++) {
    await sol(o.owner, lane, 10_000_000);
    const mine = await vaultOf(o); // the owner's wallet shows a transaction prepared now…
    nonces.push((await readPending(await openLane(o, recipient, WSOL))).nonce);
    const { ix } = ixCreatePending(PROGRAM, { owner: o.owner.publicKey, mint: o.mint, recipient: stranger.publicKey, amount: 1_000_000n, kind: 0, nonce: mine.nextNonce });
    await send([ix], [o.owner]); // …and it still works after a lane was opened
  }
  assert.deepEqual(nonces, [2n ** 48n, 2n ** 48n + 1n]);
  assert.equal((await vaultOf(o)).nextNonce, 2n);
});

test("lane: wSOL counts as SOL, and the owner can take back a token Airlock does not send", async () => {
  const o = await makeOwner(1, 60), recipient = Keypair.generate().publicKey, lane = lanePda(PROGRAM, o.vault, recipient);
  await send([...ixsWrapSol(o.owner.publicKey, lane, 7_000_000n), SystemProgram.transfer({ fromPubkey: o.owner.publicKey, toPubkey: lane, lamports: 5_000_000 })], [o.owner]);
  assert.equal((await readPending(await openLane(o, recipient, WSOL, { withTokenAccount: true }))).amount, 12_000_000n);

  const mint = await newMint(payer, 6, TOKEN_2022), ATA = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
  const mk = (owner) => new TransactionInstruction({ programId: ATA, data: Buffer.from([1]), keys: [
    { pubkey: payer.publicKey, isSigner: true, isWritable: true }, { pubkey: ata(owner, mint, TOKEN_2022), isSigner: false, isWritable: true }, { pubkey: owner, isSigner: false, isWritable: false },
    { pubkey: mint, isSigner: false, isWritable: false }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }, { pubkey: TOKEN_2022, isSigner: false, isWritable: false }] });
  const mintTo = ixMintTo(mint, ata(lane, mint, TOKEN_2022), payer.publicKey, 9e6); mintTo.programId = TOKEN_2022;
  await send([mk(lane), mk(o.owner.publicKey), mintTo], [payer]);
  await assert.rejects(openLane(o, recipient, mint));
  const rescue = ixRescueLane(PROGRAM, { owner: o.owner.publicKey, recipient, kind: 0, mint, tokenProgram: TOKEN_2022 });
  const theft = ixRescueLane(PROGRAM, { owner: o.owner.publicKey, recipient, kind: 0, mint, tokenProgram: TOKEN_2022 }); theft.keys[0].pubkey = stranger.publicKey;
  await assert.rejects(send([theft], [stranger]));
  await send([rescue], [o.owner]);
  assert.equal(await tokens(ata(o.owner.publicKey, mint, TOKEN_2022)), 9e6);
});
