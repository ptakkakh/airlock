// LLM access through OpenRouter (https://openrouter.ai), with a per-wallet choice of model and key.
//
// Server default: OPENROUTER_API_KEY + OPENROUTER_MODEL from .env (both optional).
// Per wallet: the owner can pick another model and bring their own OpenRouter key. The change is signed
// by the wallet (ed25519 over a fixed text, see settingsMessage) so nobody else can change it.
// Keys are stored encrypted (AES-256-GCM, key derived from SETTINGS_SECRET or INTERNAL_SECRET) and never
// returned by the API, only their last 4 characters.
//
// The model never decides anything: it chooses data calls and writes one sentence; gates in code decide.

import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import bs58 from "bs58";
import nacl from "tweetnacl";
import "./env.js"; // loads .env before we read process.env
import { db, now } from "./db.js";

export const OPENROUTER_URL = process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1";
export const DEFAULT_MODEL = process.env.OPENROUTER_MODEL || "anthropic/claude-opus-5.5";
const SERVER_KEY = process.env.OPENROUTER_API_KEY || "";
const DISABLED = process.env.AGENT_LLM === "0";
const SECRET = process.env.SETTINGS_SECRET || process.env.INTERNAL_SECRET || "airlock-dev-secret";

export interface LlmConfig { apiKey: string; model: string; source: "server" | "owner" }

db.exec(`CREATE TABLE IF NOT EXISTS agent_settings (
  owner TEXT PRIMARY KEY, model TEXT, api_key_enc TEXT, key_last4 TEXT, updated_at INTEGER NOT NULL
)`);

// ------------------------------------------------------------------ key encryption at rest

const aesKey = createHash("sha256").update(`airlock-settings:${SECRET}`).digest();
function seal(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", aesKey, iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
}
function open(sealed: string): string | null {
  try {
    const [iv, tag, body] = sealed.split(".").map((s) => Buffer.from(s, "base64"));
    const d = createDecipheriv("aes-256-gcm", aesKey, iv!);
    d.setAuthTag(tag!);
    return Buffer.concat([d.update(body!), d.final()]).toString("utf8");
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ settings

interface Row { owner: string; model: string | null; api_key_enc: string | null; key_last4: string | null; updated_at: number }
const getRow = (owner: string) => db.prepare("SELECT * FROM agent_settings WHERE owner = ?").get(owner) as unknown as Row | undefined;

export const serverLlm = () => !DISABLED && Boolean(SERVER_KEY);

export function publicSettings(owner: string) {
  const r = getRow(owner);
  return { owner, model: r?.model ?? null, defaultModel: DEFAULT_MODEL, keyLast4: r?.key_last4 ?? null, serverKey: Boolean(SERVER_KEY) };
}

/** Model and key for an owner's flights: their own key/model if set, else the server's; null = run without an LLM. */
export function resolveLlm(owner: string | null): LlmConfig | null {
  if (DISABLED) return null;
  const r = owner ? getRow(owner) : undefined;
  const ownKey = r?.api_key_enc ? open(r.api_key_enc) : null;
  const model = r?.model || DEFAULT_MODEL;
  if (ownKey) return { apiKey: ownKey, model, source: "owner" };
  if (SERVER_KEY) return { apiKey: SERVER_KEY, model, source: "server" };
  return null;
}

/** Must match apps/web/lib/api.ts agentSettingsMessage byte for byte. */
export const settingsMessage = (o: { owner: string; model: string; key: string; ts: number }) =>
  `Airlock agent settings\nowner: ${o.owner}\nmodel: ${o.model}\nkey: ${o.key}\nts: ${o.ts}`;

const MODEL_RE = /^[a-z0-9][a-z0-9._-]*\/[a-zA-Z0-9._:-]+$/;

export type SaveBody = { owner?: string; model?: string; key?: string; ts?: number; signature?: string; apiKey?: string };

/** Verify the wallet signature and store. Throws Error(message) with a user-readable reason. */
export function saveSettings(b: SaveBody, nowTs = now()) {
  const owner = String(b.owner ?? ""), model = String(b.model ?? "").trim(), key = String(b.key ?? ""), ts = Number(b.ts);
  let ownerBytes: Uint8Array;
  try { ownerBytes = bs58.decode(owner); } catch { throw new Error("bad owner"); }
  if (ownerBytes.length !== 32) throw new Error("bad owner");
  if (!Number.isFinite(ts) || Math.abs(nowTs - ts) > 300) throw new Error("signature expired — try again");
  if (model && (!MODEL_RE.test(model) || model.length > 120)) throw new Error("model must look like provider/model, e.g. anthropic/claude-opus-5.5");
  if (!(key === "keep" || key === "server" || /^own:[0-9a-f]{64}$/.test(key))) throw new Error("bad key field");
  const sig = Buffer.from(String(b.signature ?? ""), "base64");
  const msg = new TextEncoder().encode(settingsMessage({ owner, model, key, ts }));
  if (sig.length !== 64 || !nacl.sign.detached.verify(msg, sig, ownerBytes)) throw new Error("signature does not match this wallet");

  const prev = getRow(owner);
  if (prev && ts <= prev.updated_at) throw new Error("an equal or newer change was already saved");
  let enc = prev?.api_key_enc ?? null, last4 = prev?.key_last4 ?? null;
  if (key === "server") { enc = null; last4 = null; }
  if (key.startsWith("own:")) {
    const apiKey = String(b.apiKey ?? "").trim();
    if (!apiKey || createHash("sha256").update(apiKey).digest("hex") !== key.slice(4)) throw new Error("key does not match the signed hash");
    if (apiKey.length > 200) throw new Error("key too long");
    enc = seal(apiKey); last4 = apiKey.slice(-4);
  }
  db.prepare(`INSERT INTO agent_settings (owner, model, api_key_enc, key_last4, updated_at) VALUES (?,?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET model=excluded.model, api_key_enc=excluded.api_key_enc, key_last4=excluded.key_last4, updated_at=excluded.updated_at`)
    .run(owner, model || null, enc, last4, ts);
  return publicSettings(owner);
}

// ------------------------------------------------------------------ OpenRouter chat completions

export interface ChatTool { type: "function"; function: { name: string; description: string; parameters: Record<string, unknown> } }
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string } }
export interface ChatResult { message: { content: string | null; tool_calls?: ToolCall[] }; finish: string; model: string }

export class LlmError extends Error { constructor(msg: string, public status?: number) { super(msg); } }

export async function chat(cfg: LlmConfig, body: { messages: ChatMessage[]; tools?: ChatTool[]; max_tokens: number; effort?: "low" | "medium" | "high" }, timeoutMs = 45_000): Promise<ChatResult> {
  const res = await fetch(`${OPENROUTER_URL}/chat/completions`, {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      authorization: `Bearer ${cfg.apiKey}`,
      "content-type": "application/json",
      "x-title": "Airlock",
      "http-referer": process.env.WEB_APP_URL || "https://github.com/airlock",
    },
    body: JSON.stringify({
      model: cfg.model,
      messages: body.messages,
      ...(body.tools ? { tools: body.tools, tool_choice: "auto", parallel_tool_calls: true } : {}),
      max_tokens: body.max_tokens,
      ...(body.effort ? { reasoning: { effort: body.effort, exclude: true } } : {}),
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    let reason = text.slice(0, 160);
    try { reason = (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? reason; } catch { /* keep raw */ }
    throw new LlmError(`OpenRouter ${res.status}: ${reason}`, res.status);
  }
  const j = JSON.parse(text) as { choices?: { message: ChatResult["message"]; finish_reason?: string }[]; model?: string; error?: { message?: string } };
  if (j.error) throw new LlmError(`OpenRouter: ${j.error.message ?? "error"}`);
  const c = j.choices?.[0];
  if (!c) throw new LlmError("OpenRouter: empty response");
  return { message: c.message, finish: c.finish_reason ?? "stop", model: j.model ?? cfg.model };
}
