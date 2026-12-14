import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { PublicKey } from "@solana/web3.js";
import { IX, ACC, EV, PENDING_SIZE, AIRLOCK_ERRORS, ixCreatePending, ixRelease, ixRefund, toUnits, fromUnits, NATIVE_MINT, ata } from "../dist/index.js";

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

test("amount conversion is exact for any number of decimals", () => {
  assert.equal(toUnits("0.1", 9), 100000000n);
  assert.equal(toUnits("12.345678", 6), 12345678n);
  assert.equal(toUnits("1.999", 2), 199n);
  assert.equal(toUnits("7", 0), 7n);
  assert.equal(fromUnits(1500000000n, 9), 1.5);
});
