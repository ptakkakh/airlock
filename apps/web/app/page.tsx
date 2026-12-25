"use client";

import { MotionDialog, Scene, changeStep } from "@/components/Motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { preload } from "react-dom";
import { useRouter } from "next/navigation";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletSheet } from "@/components/Shell";
import { Wallet, Tower } from "@/components/icons";
import { Mark } from "@/components/Brand";
import { Keeper } from "@/components/landing/Keeper";
import { useCloudPassage } from "@/components/landing/CloudPassage";
import { LangToggle, useT } from "@/lib/i18n";
import { returnPath } from "@/lib/returnPath";
import { CLUSTER, IS_TEST } from "@/lib/config";
import { COINGECKO_URL } from "@airlock/shared";
import s from "./landing.module.css";

const REPO_URL = "https://github.com/ptakkakh/airlock";
const artwork = ["/landing/daylight.webp", "/landing/puffs.webp", "/landing/keeper.webp"];

function useLandingReady() {
  preload("/landing/keeper-preview.webp", { as: "image", fetchPriority: "high" });
  preload("/landing/puffs-preview.webp", { as: "image", fetchPriority: "high" });
  for (const href of artwork) preload(href, { as: "image" });
  const [images, setImages] = useState(false);
  const [keeper, setKeeper] = useState(false);
  const [expired, setExpired] = useState(false);
  const onReady = useCallback(() => setKeeper(true), []);
  const ready = (images && keeper) || expired;
  useEffect(() => {
    let active = true;
    // Share the browser's image cache with CSS and Three.js. A missing asset
    // should never keep the wallet button behind the loading screen.
    Promise.allSettled(artwork.map(src => {
      const image = new Image();
      image.src = src;
      return image.decode();
    })).then(() => { if (active) setImages(true); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setExpired(true), 3500);
    return () => clearTimeout(timer);
  }, [ready]);
  return { ready, onReady };
}

/** CoinGecko supplied the data of the recorded examples, so its credit stands next to them. */
function Credit() {
  const { t } = useT();
  return <a className={s.credit} href={COINGECKO_URL} target="_blank" rel="noopener noreferrer">
    {t("powered")} <strong>CoinGecko API</strong>
  </a>;
}

function Decisions() {
  const { lang } = useT();
  const pl = lang === "pl";
  const [show, setShow] = useState(false);
  const [fresh, setFresh] = useState(false);
  // Recorded test runs in evidence/decisions. Do not ship raw API payloads to the browser.
  return <>
    <button className={s.demo} onClick={() => setShow(true)}>
      {pl ? "Zobacz przykład" : "See an example"} <span aria-hidden>↗</span>
    </button>
    <MotionDialog open={show} onDismiss={() => setShow(false)} panelClass={s.dialog} label={pl ? "Przykładowe decyzje" : "Example decisions"}>
      <article>
        <button className={s.close} aria-label={pl ? "Zamknij" : "Close"} onClick={() => setShow(false)}>×</button>
        <div className={s.demoBrand}><Mark size={24}/> Airlock</div>
        <h2 id="decision-title">{pl ? "Jak długo czeka przelew?" : "How long does a transfer wait?"}</h2>
        <p>{pl ? "To zależy od historii odbiorcy. Oto dwa przelewy testowe z limitem od 1 do 20 minut." : "It depends on the recipient’s history. Here are two test transfers with limits of 1 to 20 minutes."}</p>
        <div className={s.options}>
          <button aria-pressed={!fresh} onClick={() => changeStep(true, () => setFresh(false))}>{pl ? "Aktywny portfel" : "Active wallet"}</button>
          <button aria-pressed={fresh} onClick={() => changeStep(false, () => setFresh(true))}>{pl ? "Nowy portfel" : "New wallet"}</button>
        </div>
        <div aria-live="polite">
          <Scene id={Number(fresh)}><div>
          <p>{fresh
            ? pl ? "Pusty adres bez żadnej historii. Nic nie przemawiało za wcześniejszym doręczeniem." : "An empty address with no history. Nothing spoke for an earlier delivery."
            : pl ? "99 dni historii i powracający płatnicy. Portfel spełnił wszystkie 6 warunków wcześniejszego doręczenia." : "99 days of history and returning payers. All six checks for early delivery passed."}</p>
          <b className={s.verdict}><Tower size={20}/>{fresh
            ? pl ? "Pełne czekanie: 20 minut." : "Full wait: 20 minutes."
            : pl ? "Najkrótsze czekanie: 1 minuta." : "Shortest wait: 1 minute."}</b>
          <p>{pl ? "Możesz cofnąć przelew do chwili doręczenia." : "You can cancel until delivery."}</p>
          <details><summary>{pl ? "Źródła i numer testu" : "Sources and test ID"}</summary><small>{fresh ? "6 × CoinGecko · 3 × RPC · 48d84ed033dd" : "20 × CoinGecko · 16 × RPC · c826b6f0a89c"}</small></details>
          </div></Scene>
        </div>
        <Credit />
      </article>
    </MotionDialog>
  </>;
}

function DemoButton() {
  const { t } = useT();
  const [playing, setPlaying] = useState(false);
  return <>
    <button className={s.watch} onClick={() => setPlaying(true)}>
      <svg width="14" height="14" viewBox="0 0 20 20" aria-hidden><path fill="currentColor" d="M5 2 18 10 5 18Z" /></svg>
      {t("watchDemo")}
    </button>
    <MotionDialog open={playing} onDismiss={() => setPlaying(false)} panelClass={s.movie} label={t("watchDemo")}>
      <header><span>{t("demoCaption")}</span><button aria-label={t("tourClose")} onClick={() => setPlaying(false)}>×</button></header>
      {/* A real video, not an animated image: the browser decodes it in hardware and plays all 60 frames a second.
          It stays mounted while the dialog animates out (the dialog unmounts it after), or the panel would
          collapse to its header on the way out. */}
      <video src="/demo/airlock.mp4" poster="/demo/poster.webp" autoPlay muted loop playsInline preload="auto" aria-label={t("demoCaption")} />
    </MotionDialog>
  </>;
}

export default function Landing() {
  const { t, lang } = useT();
  const pl = lang === "pl";
  const { publicKey } = useWallet();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { connection } = useConnection();
  const { enter: fly, active } = useCloudPassage();
  const enter = useCallback(() => {
    if (!publicKey || active) return;
    void import("@/lib/chain").then(m => m.warmHangar(connection, publicKey)).catch(() => {});
    fly(returnPath(location.search)); // back to the transfer a Telegram button opened, else the dashboard
  }, [publicKey, active, connection, fly]);
  const scene = useRef<HTMLElement>(null);
  const { ready, onReady } = useLandingReady();
  const loading = !ready && !open && !active;

  useEffect(() => {
    if (new URLSearchParams(location.search).get("connect") === "1") setOpen(true);
  }, []);
  useEffect(() => {
    if (open && publicKey) {
      setOpen(false);
      enter();
    }
  }, [open, publicKey, enter]);

  return <>
    {loading && <span className="sr-only" role="status" lang={lang}>{pl ? "Ładowanie Airlock" : "Loading Airlock"}</span>}
    <main ref={scene} className={s.landing} lang={lang} data-leaving={active} inert={loading}>
      <div className={s.weather} aria-hidden>
        <div className={s.sun} />
        <div className={s.puffs}><i/><i/><i/><i/><i/><i/></div>
      </div>
      <header className={s.bar}>
        <div className={s.brand}>
          <Mark size={37}/>Airlock
        </div>
        <LangToggle />
      </header>
      <section className={s.hero}>
        <div className={s.copy}>
          <h1>{pl ? <>Ty wysyłasz.<br/>Ja sprawdzam<br/>odbiorcę.</> : <>You hit send.<br/>I check who<br/>gets paid.</>}</h1>
          <p>{pl ? "Jestem Airlock. Przelew czeka na Solanie, a ja sprawdzam historię portfela odbiorcy. Do chwili doręczenia możesz go cofnąć." : "I’m Airlock. Your transfer waits on Solana while I check the recipient’s wallet history. You can cancel until it arrives."}</p>
          <div className={s.actions}>
            <button className={s.connect} disabled={active}
              onPointerEnter={() => router.prefetch("/app")} onFocus={() => router.prefetch("/app")}
              onClick={() => { if (publicKey) enter(); else { router.prefetch("/app"); setOpen(true); } }}>
              <Wallet size={22} />{publicKey ? t("boarding") : t("connect")}
            </button>
            <Decisions />
          </div>
        </div>
        <Keeper scene={scene} onReady={onReady} />
      </section>
      <footer className={s.bar}>
        <span><svg width="19" viewBox="0 0 24 20" fill="currentColor" aria-hidden><path d="M4 1h20l-4 4H0zm-4 7h20l4 4H4zm4 7h20l-4 4H0z"/></svg>{IS_TEST && (pl ? "Wersja testowa · " : "Preview · ")}Solana{IS_TEST && ` ${CLUSTER}`}</span>
        <DemoButton />
        <a className={s.credit} href={REPO_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
      </footer>
      <div className={s.curtain} aria-hidden><i/><i/><i/></div>
    </main>
    <WalletSheet open={open && !publicKey} onClose={() => setOpen(false)} />
  </>;
}
