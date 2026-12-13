"use client";

import { useEffect, useState } from "react";
import { HYPOTHESIS_COPY, type Hypothesis } from "@airlock/shared";
import { TopBar } from "@/components/Shell";
import { Attribution } from "@/components/Brand";
import { Skeleton } from "@/components/Skeleton";
import { api, type RadarSummary } from "@/lib/api";
import { useT } from "@/lib/i18n";
import { short } from "@/lib/format";

// Kept across tab switches: the screen shows the last summary at once and refreshes it quietly.
let lastRadar: RadarSummary | null = null;

export default function RadarPage() {
  const { t, lang, dateTime } = useT();
  const [s, setS] = useState<RadarSummary | null>(lastRadar);
  const [err, setErr] = useState(false);
  useEffect(() => { api.radar().then((r) => { lastRadar = r; setS(r); }).catch(() => setErr(true)); }, []);

  const rows = s ? [
    { k: t("early"), v: s.early, c: "var(--landed)" },
    { k: t("halfW"), v: s.half, c: "var(--action)" },
    { k: t("full"), v: s.full, c: "var(--text-3)" },
    { k: t("wouldReturn"), v: s.wouldReturn, c: "var(--return)" },
  ] : [];

  return (
    <>
      <TopBar title={t("radar")} />
      {!s && !err ? <Skeleton kind="rows" rows={4} /> : <div className="enter">
      <div className="hero radar-summary" style={{ marginBottom: 16 }}>
        
        <div className="hero__amount num">{s?.total ?? "—"} <small>{t("recipients")}</small></div>
        <div className="hero__sub">{t("radarSub")}{s?.generatedAt ? ` · ${dateTime(s.generatedAt)}` : ""}</div>
      </div>
      {err || !s || s.total === 0 ? (
        <div className="empty"><strong>{err ? (lang === "pl" ? "Nie udało się pobrać danych agenta." : "Agent data is unavailable.") : t("radarEmpty")}</strong></div>
      ) : (
        <>
          <div className="card stack">
            {rows.map((r) => (
              <div key={r.k}>
                <div className="row between" style={{ fontSize: 14, marginBottom: 6 }}><span>{r.k}</span><strong className="num">{r.v} · {Math.round((r.v / s.total) * 100)}%</strong></div>
                <div className="bar"><i style={{ width: `${(r.v / s.total) * 100}%`, background: r.c }} /></div>
              </div>
            ))}
            <p className="muted" style={{ fontSize: 12, margin: 0, lineHeight: 1.5 }}>
              {lang === "pl" ? "Symulacja na danych odbiorców USDC, bez podpisywania transakcji. Brak potwierdzonych etykiet oszustwa. Ręczna weryfikacja potencjalnych zwrotów — wiarygodni odbiorcy" : "Read-only simulation using USDC recipient data. No transactions were signed. Without confirmed fraud labels, these are estimates. Manual review of potential returns found this many likely legitimate recipients"} · {s.reviewedHonest}
            </p>
          </div>
          <div className="section-title"><h2>{lang === "pl" ? "Przykładowe portfele" : "Sample wallets"}</h2><span>{Math.min(30,s.rows.length)}</span></div>
          <div className="card">
            <table className="radar">
              <thead><tr><th>{t("recipient")}</th><th>{t("agentCol")}</th></tr></thead>
              <tbody>
                {s.rows.slice(0, 30).map((r) => (
                  <tr key={r.recipient}><td className="mono">{short(r.recipient)}</td><td>{HYPOTHESIS_COPY[r.hypothesis as Hypothesis]?.[lang] ?? HYPOTHESIS_COPY.unknown[lang]}</td></tr>
                ))}
              </tbody>
            </table>
            <Attribution>Solana RPC</Attribution>
          </div>
        </>
      )}
      </div>}
    </>
  );
}
