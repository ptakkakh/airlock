import type { Evidence, FlightDto, RadioLine, TokenInfo } from "@airlock/shared";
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
  label: (pending: string, label: string, owner: string, contact?: string) => post<{ ok: boolean }>(`/flights/${pending}/label`, { label, owner, contact }),
  announce: (pending: string, sig: string) => post<{ ok: boolean }>(`/flights/announce`, { pending, sig }),
  radar: () => get<RadarSummary>(`/radar`),
  tokens: (mints: string[]) => get<(TokenInfo & { priceUsd: number | null })[]>(`/tokens?mints=${mints.join(",")}`),
  telegramLink: (owner: string) => post<{ code: string; url: string | null }>(`/telegram/link`, { owner }),
  agentSettings: (owner: string) => get<AgentSettings>(`/agent-settings?owner=${owner}`),
  saveAgentSettings: (body: { owner: string; model: string; apiKey?: string; key: string; ts: number; signature: string }) =>
    post<AgentSettings>(`/agent-settings`, body),
  faucet: (owner: string) => post<{ ok: boolean; sig?: string }>(`/dev/faucet`, { owner }),
  radioStream: (pending: string, onLine: (l: RadioLine) => void) => {
    if (!WORKER_URL) return () => {};
    const es = new EventSource(`${WORKER_URL}/flights/${pending}/radio/stream`);
    es.onmessage = (e) => { try { onLine(JSON.parse(e.data)); } catch { /* ignore */ } };
    return () => es.close();
  },
};
