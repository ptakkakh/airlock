"use client";

import { sound } from "@/lib/sound";
import Link from "next/link";
import { DECISION_COPY, STATUS_COPY, type FlightDto } from "@airlock/shared";
import { FlightPath } from "./FlightPath";
import { Check, Clock, Close, Return } from "./icons";
import { short } from "@/lib/format";
import { useT } from "@/lib/i18n";
import { solscanTx } from "@/lib/config";
import { useRecipients } from "@/lib/recipients";

export function toneOf(f: FlightDto): "sky" | "good" | "warn" | "bad" {
  if (f.status === "landed") return "good";
  if (f.status === "returned" || f.status === "cancelled") return "bad";
  return f.decision ? DECISION_COPY[f.decision].tone : "sky";
}

export function StatusChip({ f }: { f: FlightDto }) {
  const { lang } = useT();
  const tone = toneOf(f);
  const text = f.status === "in_air" && f.decision ? DECISION_COPY[f.decision][lang] : STATUS_COPY[f.status][lang];
  return <span className={`chip ${tone === "good" ? "chip--good" : tone === "warn" ? "chip--warn" : tone === "bad" ? "chip--bad" : ""}`}>{text}</span>;
}

const statusIcons = {
  in_air: Clock,
  landed: Check,
  returned: Return,
  cancelled: Close,
} satisfies Record<FlightDto["status"], typeof Check>;

export function FlightItem({ f }: { f: FlightDto }) {
  const { token, clock } = useT();
  const label = useRecipients().find(f.recipient)?.name || f.label?.trim();
  const StatusIcon = statusIcons[f.status];
  const tone = toneOf(f);
  const av = f.status === "landed" ? "avatar--landed" : f.status === "in_air" ? (tone === "warn" ? "avatar--warn" : "") : "avatar--returned";
  return (
    <Link onNavigate={() => sound("next")} transitionTypes={["forward"]} href={`/app/transfer/${f.pending}`} className="list-item" style={{ display: "block" }}>
      <div className="row">
        <div className={`avatar ${av}`} aria-hidden>
          {label ? Array.from(label)[0].toUpperCase() : <StatusIcon size={22} />}
        </div>
        <div className="grow">
          <div className="row between">
            <strong style={{ fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{label || short(f.recipient)}</strong>
            <strong className="num" style={{ fontSize: 15, color: f.status === "returned" || f.status === "cancelled" ? "var(--text-3)" : undefined }}>{token(f.amount, f)} <small>{f.symbol}</small></strong>
          </div>
          <div className="row between" style={{ marginTop: 3 }}>
            <span className="muted num" style={{ fontSize: 13 }}>{clock(f.createdTs)}</span>
            <StatusChip f={f} />
          </div>
        </div>
      </div>
      {f.status === "in_air" && (
        <div style={{ marginTop: 12 }}>
          <FlightPath {...f} compact circling={f.decision === "extend_max" || f.decision === "refund_pending"} />
        </div>
      )}
    </Link>
  );
}

/** A plain wallet transfer (e.g. sent from Phantom): visible here, but Airlock never held it. */
export function WalletTransferItem({ w }: { w: import("@/lib/chain").WalletTransfer }) {
  const { lang, token, clock } = useT();
  const pl = lang === "pl";
  const { t } = useT();
  const list = useRecipients();
  const incoming = w.amount > 0;
  const name = !incoming && w.counterparty ? list.find(w.counterparty)?.name : "";
  const instant = list.book.instant.some((s) => s.sig === w.sig);
  const title = w.airlock
    ? (incoming ? (pl ? "Z Airlock" : "From Airlock") : (pl ? "Do Airlock" : "Into Airlock"))
    : w.counterparty
    ? `${incoming ? (pl ? "Od " : "From ") : (pl ? "Do " : "To ")}${name || short(w.counterparty)}`
    : incoming ? (pl ? `Otrzymane ${w.symbol}` : `Received ${w.symbol}`) : (pl ? `Wysłane ${w.symbol}` : `Sent ${w.symbol}`);
  return (
    <a href={solscanTx(w.sig)} target="_blank" rel="noreferrer" className="list-item wallet-item" style={{ display: "block" }}>
      <div className="row">
        <div className={`avatar avatar--plain ${w.airlock ? "avatar--move" : incoming ? "avatar--in" : "avatar--out"}`} aria-hidden><MoveIcon kind={w.airlock ? "move" : incoming ? "in" : "out"} /></div>
        <div className="grow">
          <div className="row between">
            <strong style={{ fontSize: 15, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{title}</strong>
            <strong className="num" style={{ fontSize: 15 }}>{incoming ? "+" : "−"}{token(Math.abs(w.amount), w)} <small>{w.symbol}</small></strong>
          </div>
          <div className="row between" style={{ marginTop: 3 }}>
            <span className="muted num" style={{ fontSize: 13 }}>{w.ts ? clock(w.ts) : ""}</span>
            <span className={`chip ${instant ? "chip--good" : "chip--plain"}`}>{w.airlock ? (pl ? "Między Twoimi kontami" : "Between your accounts") : incoming ? (pl ? "Wpłata do portfela" : "Received in wallet") : instant ? t("instantChip") : (pl ? "Z portfela, bez ochrony" : "From wallet, unprotected")}</span>
          </div>
        </div>
      </div>
    </a>
  );
}

/** Drawn arrows: text glyphs sit on the font's baseline and never centre in a circle. */
function MoveIcon({ kind }: { kind: "in" | "out" | "move" }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      {kind === "in" && <path d="M9 3.5v11M4.5 10 9 14.5 13.5 10" />}
      {kind === "out" && <path d="M9 14.5v-11M4.5 8 9 3.5 13.5 8" />}
      {kind === "move" && <path d="M3 5h12M12.5 2.5 15 5l-2.5 2.5M15 13H3M5.5 10.5 3 13l2.5 2.5" />}
    </svg>
  );
}
