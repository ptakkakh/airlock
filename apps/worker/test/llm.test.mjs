// Per-wallet agent settings: only a valid wallet signature changes them; own keys are stored sealed
// and only their last 4 chars are ever returned.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { Keypair } from "@solana/web3.js";
import nacl from "tweetnacl";

process.env.WORKER_DB_PATH = ":memory:";
process.env.SOLANA_CLUSTER = "localnet";
process.env.OPENROUTER_API_KEY = "";
process.env.OPENROUTER_MODEL = "anthropic/claude-opus-5.5"; // ignore the developer .env
process.env.INTERNAL_SECRET = "test-secret";

let L;
before(async () => { L = await import("../dist/llm.js"); });

const signed = (kp, model, key, ts, apiKey) => {
  const owner = kp.publicKey.toBase58();
  const msg = new TextEncoder().encode(L.settingsMessage({ owner, model, key, ts }));
  const signature = Buffer.from(nacl.sign.detached(msg, kp.secretKey)).toString("base64");
  return { owner, model, key, ts, signature, apiKey };
};
const now = () => Math.floor(Date.now() / 1000);

test("defaults: server model, no key, no LLM without any key", () => {
  const kp = Keypair.generate();
  const s = L.publicSettings(kp.publicKey.toBase58());
  assert.equal(s.model, null);
  assert.equal(s.defaultModel, "anthropic/claude-opus-5.5");
  assert.equal(s.keyLast4, null);
  assert.equal(L.resolveLlm(kp.publicKey.toBase58()), null);
});

test("owner sets model and own key; key is sealed and resolved", () => {
  const kp = Keypair.generate();
  const apiKey = "sk-or-v1-abcdef1234";
  const hash = createHash("sha256").update(apiKey).digest("hex");
  const out = L.saveSettings(signed(kp, "anthropic/claude-sonnet-5.5", `own:${hash}`, now(), apiKey));
  assert.equal(out.model, "anthropic/claude-sonnet-5.5");
  assert.equal(out.keyLast4, "1234");
  assert.ok(!JSON.stringify(out).includes(apiKey));
  const cfg = L.resolveLlm(kp.publicKey.toBase58());
  assert.deepEqual(cfg, { apiKey, model: "anthropic/claude-sonnet-5.5", source: "owner" });
});

test("another wallet's signature is rejected", () => {
  const owner = Keypair.generate(), attacker = Keypair.generate();
  const b = signed(attacker, "openai/gpt-x", "keep", now());
  b.owner = owner.publicKey.toBase58();
  assert.throws(() => L.saveSettings(b), /signature/);
});

test("key must match the signed hash; stale timestamps are refused", () => {
  const kp = Keypair.generate();
  const hash = createHash("sha256").update("real-key").digest("hex");
  assert.throws(() => L.saveSettings(signed(kp, "", `own:${hash}`, now(), "other-key")), /key does not match/);
  assert.throws(() => L.saveSettings(signed(kp, "", "keep", now() - 3600)), /expired/);
});

test("reset to server drops the own key", () => {
  const kp = Keypair.generate();
  const apiKey = "sk-or-zzzz9999";
  const t = now();
  L.saveSettings(signed(kp, "", `own:${createHash("sha256").update(apiKey).digest("hex")}`, t - 1, apiKey));
  const out = L.saveSettings(signed(kp, "", "server", t));
  assert.equal(out.keyLast4, null);
  assert.equal(L.resolveLlm(kp.publicKey.toBase58()), null);
});
