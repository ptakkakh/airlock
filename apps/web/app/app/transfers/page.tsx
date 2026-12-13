"use client";

import { ConnectGate, TopBar, useVaultOrHome } from "@/components/Shell";
import { FlightItem, WalletTransferItem } from "@/components/FlightItem";
import { Skeleton } from "@/components/Skeleton";
import { useHangar, useWalletTransfers } from "@/lib/chain";
import { useT } from "@/lib/i18n";

export default function FlightsPage() {
  const { t } = useT();
  return (
    <>
      <TopBar title={t("flights")} />
      <ConnectGate><List /></ConnectGate>

    </>
  );
}

function List() {
  const h = useHangar();
  const plain = useWalletTransfers();
  const { t, lang } = useT();
  const pl = lang === "pl";
  const ok = useVaultOrHome(h.loading, !!h.vault);
  // Wait for both sources before saying "nothing here": an empty state must never flash before the data.
  if (h.loading || !plain.loaded) return <Skeleton kind="list" rows={4} />;
  if (!ok) return null;
  const inAir = h.flights.filter((f) => f.status === "in_air");
  const rest = [
    ...h.flights.filter((f) => f.status !== "in_air").map((f) => ({ ts: f.createdTs, node: <FlightItem key={f.pending} f={f} /> })),
    ...plain.map((w) => ({ ts: w.ts, node: <WalletTransferItem key={w.sig} w={w} /> })),
  ].sort((a, b) => b.ts - a.ts);
  if (!inAir.length && !rest.length) return (
    <div className="enter empty">
      <strong>{t("noFlights")}</strong>
      <span>{pl ? "Tu zobaczysz każdy przelew: wysłany z ochroną i zwykły z portfela." : "Every transfer shows up here: protected sends and plain wallet transfers."}</span>
    </div>
  );
  return (
    <div className="enter">
      {inAir.length > 0 && <div className="section-title" style={{ marginTop: 0 }}><h2>{t("inAir")}</h2><span>{inAir.length}</span></div>}
      {inAir.length > 0 && <div className="list">{inAir.map((f) => <FlightItem key={f.pending} f={f} />)}</div>}
      {rest.length > 0 && <div className="section-title"><h2>{t("history")}</h2><span>{rest.length}</span></div>}
      {rest.length > 0 && <div className="list">{rest.map((r) => r.node)}</div>}
    </div>
  );
}
