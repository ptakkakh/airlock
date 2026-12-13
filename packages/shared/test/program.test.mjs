import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { IX, ACC, EV, PENDING_SIZE } from "../dist/index.js";

const idlPath = new URL("../../../chain/artifacts/airlock.idl.json", import.meta.url);
const camel = (s) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

test("client discriminators match the generated IDL", { skip: !existsSync(idlPath) }, () => {
  const idl = JSON.parse(readFileSync(idlPath, "utf8"));
  for (const ix of idl.instructions) assert.deepEqual([...IX[camel(ix.name)]], ix.discriminator, ix.name);
  for (const a of idl.accounts) assert.deepEqual([...ACC[a.name]], a.discriminator, a.name);
  for (const e of idl.events) assert.deepEqual([...EV[e.name]], e.discriminator, e.name);
  assert.equal(PENDING_SIZE, 8 + 32 * 4 + 8 * 6 + 1 + 1 + 32 + 2 + 1);
});
