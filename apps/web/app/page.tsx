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
import { COINGECKO_URL } from "@airlock/shared";
import s from "./landing.module.css";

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
      {pl ? "Zobacz decyzje" : "See agent decisions"} <span aria-hidden>↗</span>
    </button>
    <MotionDialog open={show} onDismiss={() => setShow(false)} panelClass={s.dialog} label={pl ? "Decyzje agenta" : "Agent decisions"}>
      <article>
        <button className={s.close} aria-label={pl ? "Zamknij" : "Close"} onClick={() => setShow(false)}>×</button>
        <div className={s.demoBrand}><Mark size={24}/> Airlock</div>
        <h2 id="decision-title">{pl ? "Jak długo czeka przelew?" : "How long does a transfer wait?"}</h2>
        <p>{pl ? "Porównaj dwie decyzje agenta z testów USDC na Solanie." : "Compare two agent decisions from test USDC transfers on Solana."}</p>
        <div className={s.options}>
          <button aria-pressed={!fresh} onClick={() => changeStep(true, () => setFresh(false))}>{pl ? "Aktywny portfel" : "Active wallet"}</button>
          <button aria-pressed={fresh} onClick={() => changeStep(false, () => setFresh(true))}>{pl ? "Nowy portfel" : "New wallet"}</button>
        </div>
        <div aria-live="polite">
          <Scene id={Number(fresh)}><div>
          <p>{fresh
            ? pl ? "Dane były niepełne. Agent nie miał podstaw do skrócenia czasu ochrony." : "The wallet had too little history to justify an earlier delivery."
            : pl ? "CoinGecko pokazało 90 dni historii. Portfel spełnił wszystkie 6 warunków wcześniejszego doręczenia." : "CoinGecko showed 90 days of history. All six checks for early delivery passed."}</p>
          <b className={s.verdict}><Tower size={20}/>{fresh
            ? pl ? "Agent zachował pełny czas ochrony." : "The agent kept the full protection time."
            : pl ? "Agent skrócił oczekiwanie do minimum." : "The agent chose the shortest wait."}</b>
          <p>{pl ? "Możesz cofnąć przelew do chwili doręczenia." : "You can cancel until delivery."}</p>
          <details><summary>{pl ? "Źródła i numer testu" : "Sources and test ID"}</summary><small>{fresh ? "3 × CoinGecko · 1 × RPC · 459af60234a2" : "7 × CoinGecko · 13 × RPC · 557d46228838"}</small></details>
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
    fly();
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
          <p>{pl ? "Jestem Airlock. Sprawdzam historię portfela w CoinGecko. Jeśli wykryję podejrzany schemat, mogę zwrócić Ci pieniądze." : "I’m Airlock. I check the wallet’s history with CoinGecko and can return your money if I spot a suspicious pattern."}</p>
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
        <span><svg width="19" viewBox="0 0 24 20" fill="currentColor" aria-hidden><path d="M4 1h20l-4 4H0zm-4 7h20l4 4H4zm4 7h20l-4 4H0z"/></svg>Solana</span>
        <DemoButton />
        <Credit />
      </footer>
      <div className={s.curtain} aria-hidden><i/><i/><i/></div>
    </main>
    <WalletSheet open={open && !publicKey} onClose={() => setOpen(false)} />
  </>;
}
