"use client";

import { use, useEffect, useState } from "react";
import type { FlightDto } from "@airlock/shared";
import { Sky, Companion } from "@/components/Sky";
import { Brand } from "@/components/Brand";
import { FlightPath } from "@/components/FlightPath";
import { api } from "@/lib/api";
import { LangToggle, useT } from "@/lib/i18n";
import { short, until } from "@/lib/format";

// Public status page for the recipient. No wallet, no jargon: when does my money arrive?
export default function Arrivals({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, clock, token } = useT();
  const [f, setF] = useState<FlightDto | null>(null);
  const [err, setErr] = useState(false);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const load = () => api.flight(id).then((x) => { setF(x); setErr(false); }).catch(() => setErr(true));
    setNow(Date.now() / 1000);
    load();
    const a = setInterval(load, 10000), b = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => { clearInterval(a); clearInterval(b); };
  }, [id]);

  const tone = !f ? "chip--plain" : f.status === "landed" ? "chip--good" : f.status === "in_air" ? "" : "chip--bad";
  const word = !f ? "—" : f.status === "landed" ? t("landed") : f.status === "in_air" ? t("inAir") : t("returnedAt");

  return (
    <div className="workspace">
      <Sky/>
      <header className="appbar"><Brand /><LangToggle /></header>
      <main className="desk public-status">
        <aside className="guide"><h1>{t("arrivals")}</h1><p>{t("recipientView")}</p><Companion /></aside>
        <div className="work-panel">

        {!(err && !f) && <div className="card status">
          <div className="status__top">
            <span className={`chip ${tone}`}>{word}</span>
            <span className="muted num" style={{ fontSize: 13 }}>{now ? clock(now) : "—"}</span>
          </div>
          <div className="status__amount num">{f ? token(f.amount, f) : "—"}{f && <small>{f.symbol}</small>}</div>
          <div className="muted" style={{ fontSize: 14 }}>{t("to")} <span className="mono">{f ? short(f.recipient, 6) : "—"}</span></div>
          {f && <div style={{ marginTop: 18 }}><FlightPath {...f} /></div>}
          {f && (
            <p className="status__line">
              {f.status === "in_air" ? <>{t("willLand")} <b className="num">{clock(f.releaseTs)}</b> ({until(f.releaseTs, now)}). {t("nothingToDo")}</>
                : f.status === "landed" ? <>{t("landedAt")} <b className="num">{clock(f.releaseTs)}</b>.</> : t("returnedAt")}
            </p>
          )}
        </div>}
        {err && !f && <div className="card empty" style={{ marginTop: 12 }}>{t("notFound")}</div>}
        </div>
      </main>
    </div>
  );
}
