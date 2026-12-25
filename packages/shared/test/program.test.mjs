import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { IX, ACC, EV, PENDING_SIZE, AIRLOCK_ERRORS, ixCreatePending, ixRelease, ixRefund, ixOpenLane, ixRescueLane, lanePda, vaultPda, decodePending, decodeVault, PENDING_FILTER, toUnits, fromUnits, NATIVE_MINT, ata } from "../dist/index.js";

const idlPath = new URL("../../../chain/artifacts/airlock.idl.json", import.meta.url);
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

test("client discriminators match the generated IDL", { skip: !existsSync(idlPath) }, () => {
  const idl = JSON.parse(readFileSync(idlPath, "utf8"));
  for (const ix of idl.instructions) assert.deepEqual([...IX[camel(ix.name)]], ix.discriminator, ix.name);
  for (const a of idl.accounts) assert.deepEqual([...ACC[a.name]], a.discriminator, a.name);
  for (const e of idl.events) assert.deepEqual([...EV[e.name]], e.discriminator, e.name);
  assert.equal(PENDING_SIZE, 8 + 32 * 4 + 8 * 6 + 1 + 1 + 32 + 2 + 1);
});

test("client account lists and error codes match the generated IDL", { skip: !existsSync(idlPath) }, () => {
  const idl = JSON.parse(readFileSync(idlPath, "utf8"));
  const n = (name) => idl.instructions.find((i) => i.name === name).accounts.length;
  const k = PublicKey.unique(), P = PublicKey.unique();
  assert.equal(ixCreatePending(P, { owner: k, mint: k, recipient: k, amount: 1n, kind: 0, nonce: 0n }).ix.keys.length, n("create_pending"));
  assert.equal(ixRelease(P, { cranker: k, vault: k, owner: k, pending: k, recipient: k, mint: k }).keys.length, n("release"));
  assert.equal(ixRefund(P, { signer: k, vault: k, owner: k, pending: k, mint: k }).keys.length, n("refund"));
  assert.equal(ixOpenLane(P, { payer: k, vault: k, recipient: k, kind: 0, mint: k, laneNonce: 0n }).ix.keys.length, n("open_lane"));
  assert.equal(ixRescueLane(P, { owner: k, recipient: k, kind: 0, mint: k }).keys.length, n("rescue_lane"));
  for (const e of idl.errors) assert.equal(AIRLOCK_ERRORS[e.code], e.name[0].toUpperCase() + e.name.slice(1), String(e.code));
});

test("SOL release pays the wallet itself; tokens go to the recipient's ATA", () => {
  const P = PublicKey.unique(), r = PublicKey.unique(), k = PublicKey.unique(), usdc = PublicKey.unique();
  const sol = ixRelease(P, { cranker: k, vault: k, owner: k, pending: k, recipient: r, mint: new PublicKey(NATIVE_MINT) });
  assert.ok(sol.keys[7].pubkey.equals(r));
  assert.ok(sol.keys[4].isWritable);
  const tok = ixRelease(P, { cranker: k, vault: k, owner: k, pending: k, recipient: r, mint: usdc });
  assert.ok(tok.keys[7].pubkey.equals(ata(r, usdc)));
});

test("a return goes to the vault, or to the owner's wallet when the money came through a lane", () => {
  const P = PublicKey.unique(), [owner, vault, pending, payer, usdc] = Array.from({ length: 5 }, () => PublicKey.unique()), sol = new PublicKey(NATIVE_MINT);
  const to = (o) => { const ix = ixRefund(P, { signer: owner, vault, owner, pending, mint: usdc, ...o }); return [ix.keys[3].pubkey.toBase58(), ix.keys[6].pubkey.toBase58()]; };
  assert.deepEqual(to({}), [owner.toBase58(), ata(vault, usdc).toBase58()]);
  assert.deepEqual(to({ fromLane: true, rentTo: payer }), [payer.toBase58(), ata(owner, usdc).toBase58()]);
  assert.deepEqual(to({ fromLane: true, rentTo: payer, mint: sol }), [payer.toBase58(), owner.toBase58()]);
});

test("a lane belongs to one owner, one recipient and one kind", () => {
  const P = PublicKey.unique(), a = PublicKey.unique(), b = PublicKey.unique(), r = PublicKey.unique(), s = PublicKey.unique();
  const all = [lanePda(P, vaultPda(P, a), r, 0), lanePda(P, vaultPda(P, a), r, 1), lanePda(P, vaultPda(P, a), s, 0), lanePda(P, vaultPda(P, b), r, 0)].map(String);
  assert.equal(new Set(all).size, 4);
  for (const x of all) assert.equal(PublicKey.isOnCurve(new PublicKey(x).toBytes()), false, "nobody holds a key to it");
});

test("accounts of the first program are still readable", () => {
  const old = Buffer.alloc(PENDING_SIZE, 1); old.set(ACC.Pending);
  const p = decodePending(old);
  assert.equal(p.fromLane, false); assert.ok(p.rentTo.equals(p.owner));
  const v = Buffer.alloc(8 + 96 + 24 + 1); v.set(ACC.Vault);
  assert.equal(decodeVault(v).laneNonce, null);
  const cur = Buffer.concat([old, Buffer.from([1]), Buffer.alloc(32, 9)]), q = decodePending(cur);
  assert.equal(q.fromLane, true); assert.deepEqual([...q.rentTo.toBytes()], Array(32).fill(9));
  assert.match(PENDING_FILTER.memcmp.bytes, /^[1-9A-HJ-NP-Za-km-z]{8,12}$/);
});

test("amount conversion is exact for any number of decimals", () => {
  assert.equal(toUnits("0.1", 9), 100000000n);
  assert.equal(toUnits("12.345678", 6), 12345678n);
  assert.equal(toUnits("1.999", 2), 199n);
  assert.equal(toUnits("7", 0), 7n);
  assert.equal(fromUnits(1500000000n, 9), 1.5);
});
