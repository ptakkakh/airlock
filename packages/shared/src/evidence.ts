// Canonical evidence JSON (sorted keys, no whitespace) and its SHA-256, which goes on-chain and into the Memo.

import { sha256 } from "@noble/hashes/sha2.js";
import { toHex } from "./program.js";

export function canonicalize(value: unknown): string {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) return "null";
    if (typeof value === "bigint") return JSON.stringify(value.toString());
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`).join(",")}}`;
}

export function evidenceHash(evidence: unknown): { json: string; hash: Uint8Array; hex: string } {
  const json = canonicalize(evidence);
  const hash = sha256(new TextEncoder().encode(json));
  return { json, hash, hex: toHex(hash) };
}

export function sha256Hex(text: string): string {
  return toHex(sha256(new TextEncoder().encode(text)));
}

export const memoText = (pending: string, action: "shorten" | "extend" | "refund", hashHex: string) =>
  `airlock:v1:${pending}:${action}:${hashHex}`;
