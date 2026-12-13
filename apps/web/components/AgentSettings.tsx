"use client";

import { explainError } from "@/lib/chain";
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { Tower } from "./icons";
import { api, agentSettingsMessage, type AgentSettings } from "@/lib/api";
import { useT, type Key } from "@/lib/i18n";

const sha256Hex = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

const toB64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

/**
 * Which AI model this wallet's agent uses, through OpenRouter. By default the server's key and model;
 * the owner may pick another model and bring their own OpenRouter key. Saving is signed by the wallet,
 * so only the owner can change it. The key is sent once, stored by the worker and never shown again.
 */
export function AgentSettingsCard() {
  const { lang, t } = useT();
  const pl = lang === "pl";
  const { publicKey, signMessage } = useWallet();
  const owner = publicKey?.toBase58() ?? "";
  const [s, setS] = useState<AgentSettings | null>(null);
  const [offline, setOffline] = useState(false);
  const [model, setModel] = useState("");
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ bad: boolean; text: Key } | null>(null);

  useEffect(() => {
    if (!owner) return;
    api.agentSettings(owner).then((x) => { setS(x); setModel(x.model ?? ""); setOffline(false); }).catch(() => setOffline(true));
  }, [owner]);

  const save = async (mode: "save" | "reset") => {
    if (!signMessage) { setNote({ bad: true, text: "noSign" }); return; }
    setBusy(true); setNote(null);
    try {
      const ts = Math.floor(Date.now() / 1000);
      const m = mode === "reset" ? "" : model.trim();
      const k = mode === "reset" ? "server" : key.trim() ? `own:${await sha256Hex(key.trim())}` : "keep";
      const sig = await signMessage(new TextEncoder().encode(agentSettingsMessage({ owner, model: m, key: k, ts })));
      const next = await api.saveAgentSettings({ owner, model: m, key: k, ts, signature: toB64(sig), apiKey: k.startsWith("own:") ? key.trim() : undefined });
      setS(next); setModel(next.model ?? ""); setKey("");
      setNote({ bad: false, text: "modelSaved" });
    } catch (e) {
      setNote({ bad: true, text: explainError(e) });
    } finally { setBusy(false); }
  };

  return (
    <div className="card agent-ai">
      <div className="row"><Tower /><div className="grow"><strong>{pl ? "Model AI agenta" : "Agent AI model"}</strong>
        <div className="muted" style={{ fontSize: 13 }}>{pl ? "Przez OpenRouter, osobno dla tego portfela" : "Through OpenRouter, separately for this wallet"}</div></div></div>

      {offline ? (
        <p className="muted" style={{ fontSize: 13, margin: "12px 0 0" }}>{pl ? "Agent jest teraz niedostępny — ustawienia będą dostępne, gdy wróci." : "The agent is offline — settings will be available when it's back."}</p>
      ) : !s ? (
        <div className="skeleton" style={{ height: 120, marginTop: 12 }} />
      ) : (
        <div className="stack" style={{ marginTop: 14, gap: 12 }}>
          <dl className="kv">
            <dt>{pl ? "Teraz" : "Now"}</dt><dd>{s.model ?? s.defaultModel}{!s.model && <span className="muted"> · {pl ? "domyślny" : "default"}</span>}</dd>
            <dt>{pl ? "Klucz" : "Key"}</dt><dd>{s.keyLast4 ? `${pl ? "Twój" : "Yours"} ••••${s.keyLast4}` : s.serverKey ? (pl ? "Airlock" : "Airlock's") : (pl ? "brak — agent działa bez AI" : "none — agent runs without AI")}</dd>
          </dl>
          <div className="field">
            <label htmlFor="model">{pl ? "Model (identyfikator z OpenRouter)" : "Model (OpenRouter id)"}</label>
            <input id="model" className="input" placeholder={s.defaultModel} value={model} onChange={(e) => setModel(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor="orkey">{pl ? "Własny klucz OpenRouter (opcjonalnie)" : "Your own OpenRouter key (optional)"}</label>
            <input id="orkey" className="input" type="password" placeholder={s.keyLast4 ? `••••${s.keyLast4}` : "sk-or-…"} value={key} onChange={(e) => setKey(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <p className="muted" style={{ fontSize: 12.5, margin: 0, lineHeight: 1.45 }}>
            {pl ? "Model tylko prowadzi śledztwo i pisze zdania. Decyzję zawsze liczą jawne reguły w kodzie — żaden model ich nie obejdzie. Klucz trafia tylko do serwera agenta i nie jest już nigdzie pokazywany."
              : "The model only runs the investigation and writes sentences. The decision is always computed by published rules in code — no model can bypass them. The key goes only to the agent server and is never shown again."}
          </p>
          {note && <div className={`note${note.bad ? " note--bad" : ""}`}>{t(note.text)}</div>}
          <button className="btn btn--soft btn--block" disabled={busy || (!key.trim() && model.trim() === (s.model ?? ""))} onClick={() => save("save")}>
            {busy ? (pl ? "Czekam na podpis…" : "Waiting for signature…") : (pl ? "Zapisz i podpisz" : "Save and sign")}
          </button>
          {(s.model || s.keyLast4) && (
            <button className="btn btn--ghost btn--block" disabled={busy} onClick={() => save("reset")}>{pl ? "Wróć do domyślnych" : "Back to defaults"}</button>
          )}
        </div>
      )}
    </div>
  );
}
