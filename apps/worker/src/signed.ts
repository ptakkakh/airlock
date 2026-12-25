// Requests only the owner of a wallet may make. A wallet address is public, so knowing it proves nothing:
// the wallet signs a fixed text (ed25519) and we rebuild that text and check the signature.

import bs58 from "bs58";
import nacl from "tweetnacl";
import { kv, now } from "./db.js";

export const SIGNATURE_TTL_SECS = 300;

export interface Signed { owner: string; ts: number; signature: unknown; message: string }

/** Throws Error(message) with a user-readable reason when the text was not signed by `owner` just now. */
export function verifyOwner(s: Signed, nowTs = now()): void {
  let key: Uint8Array;
  try { key = bs58.decode(s.owner); } catch { throw new Error("bad owner"); }
  if (key.length !== 32) throw new Error("bad owner");
  if (!Number.isFinite(s.ts) || Math.abs(nowTs - s.ts) > SIGNATURE_TTL_SECS) throw new Error("signature expired — try again");
  const sig = Buffer.from(typeof s.signature === "string" ? s.signature : "", "base64");
  if (sig.length !== 64 || !nacl.sign.detached.verify(new TextEncoder().encode(s.message), sig, key)) throw new Error("signature does not match this wallet");
}

/** Like verifyOwner, and each signature works once: `scope` remembers the newest one used. */
export function verifyOwnerOnce(scope: string, s: Signed, nowTs = now()): void {
  verifyOwner(s, nowTs);
  const k = `signed:${scope}`;
  if (s.ts <= Number(kv.get(k) ?? 0)) throw new Error("an equal or newer request was already accepted");
  kv.set(k, String(s.ts));
}
