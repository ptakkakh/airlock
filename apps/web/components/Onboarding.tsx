"use client";

import { sound } from "@/lib/sound";
import sky from "@/app/landing.module.css";
import { Reveal } from "@/components/Motion";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { api } from "@/lib/api";
import { Companion } from "./Sky";
import { Brand } from "./Brand";
import { useAirlockActions, explainError, isSignatureCancelled } from "@/lib/chain";
import { LangToggle, useT, type Key } from "@/lib/i18n";
import { short } from "@/lib/format";
import { IS_TEST } from "@/lib/config";
import { haptic } from "@/lib/telegram";

// First run for a wallet: four short scenes over the sky, then this wallet's own Airlock setup.
// One wallet = one account: everything configured here belongs to the connected address only.

const SCENE_MS = 6500;
const ART = ["1f91d", "1f4b8", "1f9fe", "1f6e1"] as const;

type Story = readonly (readonly [string, string])[] & { length: typeof ART.length };
const COPY = {
  en: [
    ["New wallet? Take a moment.", "When you send SOL or tokens to someone new, Airlock holds them on Solana while I check the recipient."],
    ["Changed your mind?", "You can cancel before delivery. Open the transfer, tap Cancel, and sign in your wallet."],
    ["I check the wallet history.", "I look at who paid this address, how quickly funds moved out and how long it’s been active."],
    ["You set the limits.", "Choose the shortest and longest wait. I can shorten the wait or return the funds to you. I can’t redirect them."],
  ],
  pl: [
    ["Nowy odbiorca? Daj sobie chwilę.", "Kiedy wysyłasz SOL lub tokeny na nowy adres, Airlock zatrzymuje środki na Solanie, a ja sprawdzam odbiorcę."],
    ["Zmiana zdania?", "Możesz cofnąć przelew do chwili doręczenia. Otwórz przelew, wybierz Cofnij i podpisz w portfelu."],
    ["Sprawdzam historię portfela.", "Sprawdzam, kto płacił na ten adres, jak szybko środki wypływały i od kiedy portfel jest aktywny."],
    ["Ty ustalasz limity.", "Wybierz najkrótszy i najdłuższy czas oczekiwania. Mogę skrócić ten czas lub zwrócić Ci środki. Nie mogę zmienić odbiorcy."],
  ],
} as const satisfies Record<"en" | "pl", Story>;

export type Activation = "idle" | "signing" | "confirmed";
type ActivationProps = { activation: Activation; onActivation: (state: Activation) => void };

export function Onboarding({ activation, onActivation, leaving }: ActivationProps & { leaving: boolean }) {
  const { lang, t } = useT();
  const pl = lang === "pl";
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {

    if (matchMedia("(prefers-reduced-motion: reduce)").matches) setPaused(true);

  }, []);
  const { publicKey } = useWallet();
  const key = publicKey ? `airlock.onboarded.${publicKey.toBase58()}` : "";
  const scenes = COPY[lang];
  const last = scenes.length; // index of the setup step
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const copy = useRef<HTMLDivElement>(null);
  const motion = useRef<Animation | null>(null);
  const destination = useRef<number | null>(null);

  // Only one step is visible. Finish its exit before replacing the words.
  useLayoutEffect(() => {
    const target = destination.current;
    destination.current = null;
    const node = copy.current ?? panel.current;
    if (target !== null && node?.animate && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      motion.current = node.animate([
        { opacity: 0, transform: "translateY(8px)" },
        { opacity: 1, transform: "none" },
      ], { duration: 210, easing: "cubic-bezier(.16,1,.3,1)" });
    }
    return () => { motion.current?.cancel(); motion.current = null; };
  }, [i, last]);

  // a wallet that has seen the story goes straight to its setup
  useEffect(() => { if (key && localStorage.getItem(key)) setI(last); }, [key, last]);

  const go = useCallback((n: number, automatic = false) => {
    const next = Math.max(0, Math.min(last, n));
    if (next === i || destination.current !== null) return;
    destination.current = next;
    if (!automatic) haptic("light");
    if (!automatic && next === last) sound("setup");
    const swap = () => {
      if (next === last && key) localStorage.setItem(key, "1");
      dialog.current?.scrollTo(0,0);
      setI(next);
    };
    const node = i === last || next === last ? panel.current : copy.current;
    if (!node?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return swap();
    // Continue from the current frame if the next tap interrupts an entrance.
    const { opacity, transform } = getComputedStyle(node);
    motion.current?.cancel();
    const exit = node.animate([{ opacity, transform }, { opacity: 0, transform }], {
      duration: 95, easing: "ease-in", fill: "forwards",
    });
    motion.current = exit;
    exit.onfinish = swap;
  }, [last, key, i]);

  useEffect(() => {
    if (i >= last || paused) return;
    const id = setTimeout(() => go(i + 1, true), SCENE_MS);
    return () => clearTimeout(id);
  }, [i, last, paused, go]);

  useEffect(() => {
    if (i === last) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === " " && e.target instanceof HTMLButtonElement) return;
      if (e.key === "ArrowRight" || e.key === " ") go(i + 1);
      if (e.key === "ArrowLeft") go(i - 1);
      if (e.key === "Escape") go(last);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [i, last, go]);

  const setup = i === last;

  return (
    <div ref={dialog} className="story" data-leaving={leaving} inert={leaving}>
      <div className="story-inner">
        <header className="appbar">
          <Brand />
          <div className="account">
            <LangToggle/>
            {!setup && <button className="story-link" onClick={()=>go(last)}>{pl ? "Pomiń" : "Skip"}</button>}
          </div>
        </header>
        <div className={`story-grid${setup ? " setup" : ""}${leaving ? " " + sky.departing : ""}`}>
          <div className="story-panel" ref={panel}>
          {setup ?
            <Setup activation={activation} onActivation={onActivation} address={publicKey?.toBase58() ?? ""} onReplay={()=>go(0)}/> :
            <div className="story-content">
              <div className="story-meta">
                {/* Phones: back sits beside the progress so the centred Continue stands alone. Desktop shows the one below. */}
                <button className="story-link story-back story-back--top" onClick={()=>go(i-1)} disabled={i===0} aria-hidden={i===0}>
                  <svg aria-hidden width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M8.5 3 4.5 7l4 4"/></svg>
                  <span>{t("back")}</span>
                </button>
                <div className="story-progress">
                  {scenes.map(([name],n)=><button key={n} aria-label={name} onClick={()=>go(n)} aria-current={i===n ? "step" : undefined}>
                    <span className={n<i ? "complete" : n===i && !paused ? "running" : ""} style={{animationDuration:SCENE_MS+"ms"}}/>
                  </button>)}
                </div>
                <button className="story-link story-pause" onClick={()=>setPaused(!paused)} aria-pressed={paused}>{paused ? (pl ? "Wznów" : "Resume") : (pl ? "Pauza" : "Pause")}</button>
              </div>
              <div ref={copy} className="story-pages" aria-live="polite" aria-atomic="true">
                {scenes.map(([title, body], n) => (
                  <div key={n} className="story-copy" aria-hidden={i !== n}>
                    <h1>
                      {title.slice(0, title.lastIndexOf(" ") + 1)}
                      <span>{title.slice(title.lastIndexOf(" ") + 1)}<img src={`/emoji/${ART[n]}.png`} width="72" height="72" alt="" /></span>
                    </h1>
                    <p>{body}</p>
                  </div>
                ))}
              </div>
              <div className="story-actions">
                {/* primary first, on the text's left edge (as on the landing); back follows as a quiet link */}
                <button className="story-next" onClick={()=>go(i+1)}>{i===last-1 ? (pl ? "Wybierz limity" : "Set limits") : t("next")}</button>
                {i>0 && <button className="story-link story-back--row" onClick={()=>go(i-1)}>{t("back")}</button>}
              </div>
            </div>}
          </div>
          <div className="story-keeper" data-step={i}><Companion/></div>
        </div>
      </div>
    </div>
  );
}


// Shared axis for all presets, built like a ruler: labelled landmarks at equal spacing,
// values in between placed linearly. It runs from the shortest to the longest preset time.
const LANDMARKS = [60, 600, 3600, 6 * 3600, 86400, 2 * 86400, 3 * 86400];
const axisFor = (all: { floor: number; max: number }[]) => {
  const lo = Math.min(...all.map(x => x.floor)), hi = Math.max(...all.map(x => x.max));
  return LANDMARKS.filter(x => x >= lo && x <= hi);
};
const place = (axis: number[], secs: number) => {
  const last = axis.length - 1;
  if (secs <= axis[0]!) return 0;
  if (secs >= axis[last]!) return 100;
  const i = axis.findIndex((x, n) => secs >= x && secs <= axis[n + 1]!);
  return ((i + (secs - axis[i]!) / (axis[i + 1]! - axis[i]!)) / last) * 100;
};

function Setup({ activation, onActivation, address, onReplay }: ActivationProps & { address: string; onReplay: () => void }) {
  const { t, lang, duration } = useT();
  const actions = useAirlockActions();
  const { connection } = useConnection();
  const { wallet, disconnect } = useWallet();
  const walletName = wallet?.adapter.name === "Burner Wallet" ? t("burner") : wallet?.adapter.name;
  const pl = lang === "pl";
  const [day, careful, maxSafe] = pl ? ["Dzień", "Ostrożnie", "Najbezpieczniej"] : ["Day", "Careful", "Max safety"];
  const presets = IS_TEST
    ? [{ floor: 60, max: 20 * 60, name: pl ? "Szybko" : "Quick" }, { floor: 600, max: 6 * 3600, name: day }, { floor: 1800, max: 48 * 3600, name: careful }]
    : [{ floor: 600, max: 6 * 3600, name: day }, { floor: 1800, max: 24 * 3600, name: careful }, { floor: 3600, max: 72 * 3600, name: maxSafe }];
  const axis = axisFor(presets);
  const [pick, setPick] = useState(0);
  const busy = activation !== "idle";
  const [err, setErr] = useState<Key | null>(null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  const p = presets[pick]!;
  const choose = (n: number, focus = false) => {
    const next = (n + presets.length) % presets.length;
    if (next !== pick) haptic("light");
    setPick(next);
    if (focus) rows.current[next]?.focus();
  };
  return (
    <div className="limits">
      <p className="limits__eyebrow">
        {pl ? "Połączony:" : "Connected:"} {walletName} <span className="num">{short(address, 4)}</span>
        {/* disconnecting leads back to the wallet list (Shell), so this is also the way to pick another one */}
        <button className="limits__switch" disabled={busy} onClick={() => void disconnect()}>{pl ? "Zmień" : "Change"}</button>
      </p>
      <h1 className="limits__title">{pl ? "Ile ma czekać przelew do nowej osoby?" : "How long should a transfer to someone new wait?"}</h1>
      <div className="presets" role="radiogroup" aria-label={pl ? "Czas ochrony" : "Protection time"}
        onKeyDown={e => {
          if (e.key === "ArrowDown" || e.key === "ArrowRight") { e.preventDefault(); choose(pick + 1, true); }
          if (e.key === "ArrowUp" || e.key === "ArrowLeft") { e.preventDefault(); choose(pick - 1, true); }
        }}>
        {presets.map((x, n) => (
          <button key={x.name} ref={el => { rows.current[n] = el; }} className="preset" role="radio" disabled={busy} aria-checked={pick === n}
            tabIndex={pick === n ? 0 : -1} onClick={() => choose(n)}>
            <span className="preset__name">{x.name}</span>
            <span className="preset__range num">{duration(x.floor)} {pl ? "do" : "to"} {duration(x.max)}</span>
          </button>
        ))}
      </div>
      {/* One shared axis for every preset (evenly spaced landmarks), so choices differ in where and how long. */}
      <div className="timeline" aria-hidden style={{ "--from": `${place(axis, p.floor)}%`, "--to": `${place(axis, p.max)}%` } as CSSProperties}>
        <div className="timeline__notes">
          <span className="timeline__note num">{duration(p.floor)} – {duration(p.max)}</span>
        </div>
        <div className="timeline__track"><i className="timeline__wait" /><i className="timeline__open" /></div>
        <div className="timeline__ticks">
          {axis.map(x => <span key={x} className="num" style={{ left: `${place(axis, x)}%` }}>{duration(x)}</span>)}
        </div>
      </div>
      <p className="limits__summary">
        {pl
          ? "Do najwcześniejszego czasu przelew zawsze czeka. Potem mogę go doręczyć, jeśli odbiorca wygląda bezpiecznie. Do chwili doręczenia możesz go cofnąć."
          : "Until the earliest time, the transfer always waits. After that, I can deliver it if the recipient checks out. Until delivery, you can cancel."}
      </p>
      <Reveal>{err && <p className="limits__error" role="alert">{t(err)}</p>}</Reveal>
      <div className="limits__actions">
        <button className="story-next" disabled={busy} data-state={activation} aria-live="polite"
          onClick={async () => {
            onActivation("signing"); setErr(null);
            try {
              // test network: a brand-new wallet has no SOL for fees, so the faucet tops it up (and adds test USDC) first
              const sol = IS_TEST && address ? await connection.getBalance(new PublicKey(address), "confirmed") : null;
              if (address && sol !== null && sol < 5_000_000) {
                // no faucet is no obstacle to a wallet that can pay by itself; to an empty one it is the reason to name
                await api.faucet(address).catch((e: unknown) => {
                  if (sol < 2_000_000) throw /^429/.test(String((e as Error)?.message)) ? new Error("too many requests") : new Error("insufficient SOL");
                });
              }
              await actions.initVault(p.floor, p.max);
              onActivation("confirmed");
              haptic("success");
              sound("success");
            } catch (e) {
              onActivation("idle");
              if (isSignatureCancelled(e)) {
                setErr("cancelledSignature");
              } else {
                setErr(explainError(e));
                haptic("error");
                sound("error");
              }
            }
          }}>
          {activation === "confirmed" ? (pl ? "Ochrona aktywna" : "Protection active") : busy ? t("signing") : t("createVault")}
        </button>
        <button className="story-link" disabled={busy} onClick={onReplay}>{pl ? "Obejrzyj jeszcze raz" : "Watch again"}</button>
      </div>
      <p className="limits__fine">
        {pl ? "Limity zapisuję na Solanie, tylko dla tego portfela." : "I save these limits on Solana, for this wallet only."}
        {IS_TEST && (pl ? " To sieć testowa, SOL i tokeny nie są tu prawdziwe." : " This is a test network, so the SOL and tokens aren’t real.")}
      </p>
    </div>
  );
}
