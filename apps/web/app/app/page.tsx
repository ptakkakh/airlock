"use client";

import { sound } from "@/lib/sound";
import { Reveal, MotionDialog } from "@/components/Motion";
import Link from "next/link";
import { useCloudPassage } from "@/components/landing/CloudPassage";
import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConnectGate, TopBar } from "@/components/Shell";
import { FlightItem, WalletTransferItem } from "@/components/FlightItem";
import { Companion } from "@/components/Sky";
import { Skeleton } from "@/components/Skeleton";
import { Onboarding, type Activation } from "@/components/Onboarding";
import { AssetTabs, useAssetChoice } from "@/components/AssetPicker";
import { Tour, TOUR_EVENT } from "@/components/Tour";
import { Cloud, Fuel, Plane, Shield, Wallet } from "@/components/icons";
import { useHangar, useWalletTransfers, explainError } from "@/lib/chain";
import { useT, type Key } from "@/lib/i18n";
import { IS_TEST } from "@/lib/config";
import { api } from "@/lib/api";
import { haptic } from "@/lib/telegram";

export default function HangarPage() {
  return (
    <>
      <TopBar />
      <ConnectGate>
        <HangarInner />
      </ConnectGate>
    </>
  );
}

function HangarInner() {
  const h = useHangar();
  const { active, flyThrough } = useCloudPassage();
  const [activation, setActivation] = useState<Activation>("idle");
  const [leaving, setLeaving] = useState(false);
  const ready = !!h.vault;

  // Keep the setup mounted even if polling sees the vault before signing resolves.
  useEffect(() => {
    if (activation !== "confirmed") return;
    // The existing poll retries a delayed or failed read without another signature.
    void h.refresh().catch(() => {});
  }, [activation, h.refresh]);

  useEffect(() => {
    if (activation !== "confirmed" || !ready || active || leaving) return;
    const timer = setTimeout(() => {
      setLeaving(true);
      flyThrough(() => {
        window.scrollTo({ top: 0, behavior: "instant" });
        setActivation("idle");
        setLeaving(false);
      });
    }, 380);
    return () => clearTimeout(timer);
  }, [activation, ready, active, leaving, flyThrough]);
  const { t, lang, duration, token } = useT();
  const [asset, chooseAsset] = useAssetChoice(h.assets);
  const pl = lang === "pl";
  const plain = useWalletTransfers();
  // The help tour runs only when asked: the "?" button (here) or /app?tour=1 (from another screen).
  const [touring, setTouring] = useState(false);
  const onDashboard = !h.loading && !!h.vault && activation === "idle" && !active && !leaving;
  useEffect(() => {
    if (!onDashboard) return;
    const start = () => setTouring(true);
    addEventListener(TOUR_EVENT, start);
    let id: ReturnType<typeof setTimeout> | undefined;
    if (new URLSearchParams(location.search).get("tour") === "1") {
      history.replaceState(null, "", "/app");
      id = setTimeout(start, 450);
    }
    return () => { removeEventListener(TOUR_EVENT, start); clearTimeout(id); };
  }, [onDashboard]);
  const { publicKey } = useWallet();
  const [faucet, setFaucet] = useState<null | "busy" | "done" | Key>(null);
  // what is on the way and what came back, for the token on screen
  const inAir = h.flights.filter((f) => f.status === "in_air" && f.mint === asset?.mint);
  const onTheWay = inAir.reduce((sum, f) => sum + f.amount, 0);
  // Airlock sends and plain wallet transfers, newest first, in one list.
  const activity = [
    ...h.flights.map((f) => ({ ts: f.createdTs, key: f.pending, node: <FlightItem key={f.pending} f={f} /> })),
    ...plain.map((w) => ({ ts: w.ts, key: w.sig, node: <WalletTransferItem key={w.sig} w={w} /> })),
  ].sort((a, b) => b.ts - a.ts).slice(0, 6);
  const getTestUsdc = async () => {
    if (!publicKey) return;
    setFaucet("busy");
    try { const got = await api.faucet(publicKey.toBase58()); setFaucet(got.usdc === false ? "failed" : "done"); haptic("success"); void h.refresh(); }
    catch (e) { setFaucet(explainError(e)); sound("error"); }
  };

  // loading mirrors the loaded dashboard piece by piece (amount, two buttons, activity rows), so nothing jumps
  if (h.loading) return (
    <>
      <section className="balance balance--loading" role="status" aria-label={pl ? "Wczytuję saldo" : "Loading balance"}>
        <Companion>
          <div className="funds">
            <h1 className="hero__label"><Wallet size={22} />{t("walletBalance")}</h1>
            <div className="hero__amount" aria-hidden><i className="skel-amount" /></div>
            {h.stalled && <p className="loading-note">{pl ? "Sieć Solana chwilowo nie odpowiada. Próbuję dalej, nic nie musisz robić." : "The Solana network isn’t answering right now. I keep trying, you don’t need to do anything."}</p>}
          </div>
        </Companion>
        <div className="actions" aria-hidden><i className="skel-pill skel-pill--wide" />{IS_TEST && <i className="skel-pill" />}</div>
      </section>
      <div className="balance-grid">
        <section className="work-panel activity">
          <div className="section-title"><h2>{pl ? "Aktywność" : "Activity"}</h2></div>
          <Skeleton kind="list" rows={3} />
        </section>
      </div>
    </>
  );
  if (!h.vault || activation !== "idle") {
    return <Onboarding activation={activation} onActivation={setActivation} leaving={leaving} />;
  }

  return (
    <>
      <section className="balance">
        <Companion>
          <div className="funds">
            <h1 className="hero__label"><Wallet size={22} />{t("walletBalance")}</h1>
            {asset && <>
              <div className="hero__amount num" data-tour="balance">{token(asset.wallet, asset)}<small>{asset.symbol}</small></div>
              {onTheWay > 0 && <div className="row wallet-sum"><Shield size={18}/>{t("onTheWay")} <strong>{token(onTheWay, asset)} {asset.symbol}</strong></div>}
              {asset.vault > 0 && (
                <div className="row wallet-sum parked">
                  <span>{t("parked")} <strong className="num">{token(asset.vault, asset)} {asset.symbol}</strong></span>
                  <Link prefetch={active ? false : null} href={`/app/send?home=1&mint=${asset.mint}`}>{t("moveToWallet")}</Link>
                </div>
              )}
            </>}
            <AssetTabs assets={h.assets} value={asset?.mint} onChange={chooseAsset} balance={(a) => a.wallet} label={t("yourTokens")} />
          </div>
        </Companion>
        <div className="actions">
          <Link prefetch={active ? false : null} className="btn btn--primary" href={asset ? `/app/send?mint=${asset.mint}` : "/app/send"} data-tour="send"><Plane/>{t("sendProtected")}</Link>
          {IS_TEST && (
            <button className="btn btn--soft" disabled={faucet === "busy"} onClick={getTestUsdc}><Fuel/>{faucet === "busy" ? t("requesting") : t("testUsdc")}</button>
          )}
        </div>
        {faucet && faucet !== "busy" && <p className="faucet-note" role="status">{faucet === "done" ? t("faucetDone") : t(faucet)}</p>}
      </section>
      <div className="balance-grid enter">
        <section className="work-panel activity">
          <div className="section-title"><h2>{pl ? "Aktywność" : "Activity"}</h2>
            <Link prefetch={active ? false : null} href="/app/transfers">{pl ? "Wszystkie przelewy" : "All transfers"} →</Link>
          </div>
          {activity.length > 0 ? (
            <div className="list" data-tour="activity">{activity.map((a) => a.node)}</div>
          ) : <div className="empty" data-tour="activity">
            <Cloud size={38}/><strong>{t("noFlights")}</strong>
            <span>{pl ? "Tu zobaczysz status każdego przelewu." : "Track each transfer here once you send something."}</span>
          </div>}
        </section>
        <section className="work-panel policy">
          <div className="section-title"><h2>{t("window")}</h2><Link prefetch={active ? false : null} href="/app/settings">{t("flightPlan")} →</Link></div>
          <div className="duration-pair" data-tour="policy">
            <div><small>{t("floor")}</small><strong>{duration(h.vault.floorSecs)}</strong></div>
            <div><small>{t("max")}</small><strong>{duration(h.vault.maxSecs)}</strong></div>
          </div>
          <p>{t("trust")}</p>
          <div className="agent-state"><Shield size={17}/>{h.workerOnline ? t("liveTower") : t("workerOff")}</div>
        </section>
      </div>
      <Tour active={touring} onClose={() => setTouring(false)} />
    </>
  );
}

