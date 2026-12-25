import type { Decision, Evidence, ExplanationCard, FlightDto, RadioLine, TokenInfo, WarningLevel } from "@airlock/shared";
import { WORKER_URL } from "./config";

async function get<T>(path: string): Promise<T> {
  if (!WORKER_URL) throw new TypeError("Failed to fetch");
  const r = await fetch(`${WORKER_URL}${path}`, { cache: "no-store" });
  if (!r.ok) throw new Error(`${r.status} ${path}`);
  return r.json() as Promise<T>;
}
async function post<T>(path: string, body: unknown): Promise<T> {
  if (!WORKER_URL) throw new TypeError("Failed to fetch");
  const r = await fetch(`${WORKER_URL}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

export interface RadarSummary {
  generatedAt: number | null;
  total: number;
  early: number;
  half: number;
  full: number;
  wouldReturn: number;
  reviewedHonest: number;
  rows: { recipient: string; decision: string; hypothesis: string }[];
}


/** `complete`: false = some data could not be read, so the answer says nothing about the recipient */
export interface RecipientCheck {
  decision: Decision; complete: boolean; card: ExplanationCard;
  /** missing from a worker released before warnings */
  warning?: WarningLevel;
}

export interface AgentSettings {
  owner: string;
  /** model id on OpenRouter, e.g. "anthropic/claude-opus-4.5"; null = server default */
  model: string | null;
  defaultModel: string;
  /** last 4 chars of the owner's own OpenRouter key, null when the server key is used */
  keyLast4: string | null;
  /** whether the server has its own key (otherwise the agent runs the fixed plan without an LLM) */
  serverKey: boolean;
}

/** The exact text the wallet signs to change agent settings. The worker rebuilds and verifies it. */
export const agentSettingsMessage = (o: { owner: string; model: string; key: string; ts: number }) =>
  `Airlock agent settings\nowner: ${o.owner}\nmodel: ${o.model}\nkey: ${o.key}\nts: ${o.ts}`;

export const api = {
  flights: (owner: string) => get<FlightDto[]>(`/flights?owner=${owner}`),
  flight: (pending: string) => get<FlightDto>(`/flights/${pending}`),
  radio: (pending: string) => get<RadioLine[]>(`/flights/${pending}/radio`),
  evidence: (hash: string) => get<Evidence>(`/evidence/${hash}.json`),
  recheck: (pending: string) => post<{ ok: boolean }>(`/flights/${pending}/recheck`, {}),
  /** signed over transferDetailsMessage (@airlock/shared) */
  label: ({ pending, ...body }: { pending: string; owner: string; label: string; contact: string; ts: number; signature: string }) => post<{ ok: boolean }>(`/flights/${pending}/label`, body),
  announce: (pending: string, sig: string) => post<{ ok: boolean }>(`/flights/announce`, { pending, sig }),
  radar: () => get<RadarSummary>(`/radar`),
  tokens: (mints: string[]) => get<(TokenInfo & { priceUsd: number | null })[]>(`/tokens?mints=${mints.join(",")}`),
  /** what the agent knows about an address before anything is signed */
  check: (o: { recipient: string; kind: 0 | 1; contact: string }) => get<RecipientCheck>(`/check?${new URLSearchParams({ recipient: o.recipient, kind: String(o.kind), ...(o.contact ? { contact: o.contact } : {}) })}`),
  /** signed over telegramLinkMessage (@airlock/shared) */
  telegramLink: (body: { owner: string; ts: number; signature: string }) => post<{ code: string; url: string | null }>(`/telegram/link`, body),
  agentSettings: (owner: string) => get<AgentSettings>(`/agent-settings?owner=${owner}`),
  saveAgentSettings: (body: { owner: string; model: string; apiKey?: string; key: string; ts: number; signature: string }) =>
    post<AgentSettings>(`/agent-settings`, body),
  faucet: (owner: string) => post<{ ok: boolean; sig?: string; usdc?: boolean }>(`/dev/faucet`, { owner }),
  radioStream: (pending: string, onLine: (l: RadioLine) => void) => {
    if (!WORKER_URL) return () => {};
    const es = new EventSource(`${WORKER_URL}/flights/${pending}/radio/stream`);
    es.onmessage = (e) => { try { onLine(JSON.parse(e.data)); } catch { /* ignore */ } };
    return () => es.close();
  },
};
