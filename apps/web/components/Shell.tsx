"use client";

import { sound } from "@/lib/sound";
import { useCloudPassage } from "./landing/CloudPassage";
import { MotionDialog, Scene } from "@/components/Motion";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import type { WalletName } from "@solana/wallet-adapter-base";
import { Sky, Companion } from "./Sky";
import { Brand } from "./Brand";
import { TOUR_EVENT } from "./Tour";
import { Back, Board, Gear, Hangar, People, Plane, Wallet } from "./icons";
import { LangToggle, useT } from "@/lib/i18n";
import { short } from "@/lib/format";
import { connectUrl } from "@/lib/returnPath";
import { IS_TEST, solscanAccount } from "@/lib/config";
import { inTelegram, tg } from "@/lib/telegram";


export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const helpRouter = useRouter();
  // Help opens the tour on the dashboard; from another screen it goes there first.
  const openHelp = () => {
    sound("open");
    if (path === "/app") dispatchEvent(new Event(TOUR_EVENT));
    else helpRouter.push("/app?tour=1");
  };
  const { active } = useCloudPassage();
  const { t, lang } = useT();
  const gate = useWalletGate();
  const pl = lang === "pl";
  const home = path === "/app";
  const detail = path.startsWith("/app/transfer/");
  const tabs = [
    { href: "/app", label: t("tabHome"), icon: <Hangar /> },
    { href: "/app/recipients", label: t("people"), icon: <People /> },
    { href: "/app/send", label: t("send"), icon: <Plane /> },
    { href: "/app/transfers", label: t("flights"), icon: <Board /> },
    { href: "/app/settings", label: t("flightPlan"), icon: <Gear /> },
  ];
  const intro = {
    "/app/send": pl ? ["Przelew", "Przed podpisaniem sprawdź adres, kwotę i czas ochrony."] : ["Send", "Review the address, amount and protection time before signing."],
    "/app/recipients": pl ? ["Twoi odbiorcy", "Ty decydujesz, komu ufasz. Zaufani dostają pieniądze od razu, reszta najpierw czeka."] : ["Your recipients", "You decide whom to trust. Trusted recipients get the money straight away, everyone else waits first."],
    "/app/radar": pl ? ["Decyzje agenta", "Zobacz, jak historia portfela wpływa na czas ochrony."] : ["Agent decisions", "See how wallet history changes the protection time."],
    "/app/transfers": pl ? ["Twoje przelewy", "Wybierz przelew, aby zobaczyć jego status i decyzje agenta."] : ["Your transfers", "Choose a transfer to see its status and the agent’s decisions."],
    "/app/settings": pl ? ["Twoja ochrona", "Sprawdź limity, ustawienia agenta i powiadomienia."] : ["Your protection", "Review your limits, agent preferences and alerts."],
  }[path] ?? (pl ? ["Szczegóły przelewu", "Śledź status przelewu i sprawdź, co wpłynęło na decyzję agenta."] : ["Transfer details", "Track your payment and see what informed the agent’s decision."]);
  return (
    <div className="workspace">
      <Sky />
      {gate === "ready" && <>
        <header className="appbar">
          <Brand href="/app" />
          <nav className="tabbar" aria-label={pl ? "Nawigacja" : "Main"}>
            {tabs.map(tab => (
              <Link prefetch={active ? false : null} key={tab.href} href={tab.href} className="tab" data-tour={tab.href === "/app/recipients" ? "people" : undefined} onNavigate={() => { if (path !== tab.href) sound("select"); }}
                aria-current={(detail ? "/app/transfers" : path) === tab.href ? "page" : undefined}>
                {tab.icon}<span>{tab.label}</span>
              </Link>
            ))}
          </nav>
          <div className="account"><LangToggle onHelp={openHelp} /><WalletPill /></div>
        </header>
        {IS_TEST && <div className="network">{t("demoNote")}</div>}
        <Scene id={path} skipEnter={active}>
        <main className={home ? "dashboard" : "desk"}>
          {home ? children : <>
            <aside className="guide">
              <h1>{intro[0]}</h1>
              <p>{intro[1]}</p>
              <Companion />
            </aside>
            <div className="work-panel">{children}</div>
          </>}
        </main>
        </Scene>
      </>}
    </div>
  );
}

/** Top bar: back button (or Telegram BackButton), title, wallet pill. */
export function TopBar({ title, back }: { title?: ReactNode; back?: string }) {
  const router = useRouter();
  const { t } = useT();
  useEffect(() => {
    const b = tg()?.BackButton;
    if (!b) return;
    const go = () => (back ? router.push(back, { transitionTypes: ["backward"] }) : router.back());
    if (back) { b.show(); b.onClick(go); } else b.hide();
    return () => { b.offClick(go); };
  }, [back, router]);
  if (!title && !back) return null;
  return (
    <header className="topbar">
      {back && !inTelegram() ? (
        <Link href={back} onNavigate={() => sound("back")} transitionTypes={["backward"]} className="icon-btn" aria-label={t("back")}><Back /></Link>
      ) : title ? <span style={{ width: 40 }} /> : <Brand href="/app" />}
      {title && <span className="topbar__title">{title}</span>}
      <span aria-hidden />
    </header>
  );
}

export function WalletPill() {
  const { publicKey, disconnect } = useWallet();
  const [open, setOpen] = useState(false);
  const { t } = useT();
  if (!publicKey)
    return (
      <>
        <button className="btn btn--soft btn--sm" onClick={() => setOpen(true)}><Wallet size={16} />{t("connect")}</button>
        <WalletSheet open={open} onClose={() => setOpen(false)} />
      </>
    );
  return <WalletMenu address={publicKey.toBase58()} onDisconnect={() => disconnect()} />;
}

/** The address pill opens a small menu; disconnecting is a deliberate last item, never the click itself. */
function WalletMenu({ address, onDisconnect }: { address: string; onDisconnect: () => void }) {
  const { t, lang } = useT();
  const { wallet } = useWallet();
  const pl = lang === "pl";
  const name = wallet?.adapter.name === "Burner Wallet" ? t("burner") : wallet?.adapter.name;
  const [open, setOpenRaw] = useState(false);
  // The panel stays mounted while it plays its leave animation, like every other overlay here.
  const [shown, setShown] = useState(false);
  const setOpen = (next: boolean | ((o: boolean) => boolean)) => setOpenRaw((o) => {
    const v = typeof next === "function" ? next(o) : next;
    if (v) setShown(true);
    return v;
  });
  const [copied, setCopied] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("keydown", esc); };
  }, [open]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); setTimeout(() => setCopied(false), 1600); } catch {}
  };
  return (
    <div className="wallet-menu" ref={root}>
      <button className="btn btn--ghost btn--sm" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Wallet size={16}/><span className="mono">{short(address, 4)}</span>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden className="wallet-menu__chev"><path d="M3 4.5 6 7.5 9 4.5"/></svg>
      </button>
      {shown && (
        <div className={`wallet-menu__panel${open ? "" : " is-leaving"}`} role="menu" inert={!open}
          onAnimationEnd={() => { if (!open) setShown(false); }}>
          <div className="wallet-menu__head">
            <small>{pl ? "Połączony portfel" : "Connected wallet"}{name ? `: ${name}` : ""}</small>
            <span className="mono">{address}</span>
          </div>
          <button role="menuitem" onClick={copy}>{copied ? (pl ? "Skopiowano" : "Copied") : (pl ? "Kopiuj adres" : "Copy address")}</button>
          <a role="menuitem" href={solscanAccount(address)} target="_blank" rel="noreferrer">{pl ? "Zobacz na Solscan" : "View on Solscan"} ↗</a>
          <button role="menuitem" className="wallet-menu__out" onClick={() => { setOpen(false); onDisconnect(); }}>{pl ? "Rozłącz portfel" : "Disconnect wallet"}</button>
        </div>
      )}
    </div>
  );
}

export function WalletSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useT();
  return (
    <MotionDialog open={open} onDismiss={onClose} label={t("gateTitle")}>
      <WalletOptions active={open} onClose={onClose} />
    </MotionDialog>
  );
}

function WalletOptions({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { wallets, select, connect, wallet, connecting, connected } = useWallet();
  const { t, lang } = useT();
  const [picked, setPicked] = useState<WalletName | null>(null);
  // select() swaps the adapter on the next render; connect only once it is the picked one,
  // and close the sheet when the wallet reports connected (not when connect() returns).
  // The provider has autoConnect: selecting a wallet connects it. Calling connect() at the same moment races
  // with that and can leave the adapter connected while the context still says "not connected".
  // So connect by hand only if nothing has happened shortly after selecting.
  useEffect(() => {
    if (!active || !picked || wallet?.adapter.name !== picked || connected || connecting) return;
    const id = setTimeout(() => { connect().catch(() => setPicked(null)); }, 1200);
    return () => clearTimeout(id);
  }, [active, picked, wallet, connected, connecting, connect]);
  useEffect(() => { if (active && picked && connected) onClose(); }, [active, picked, connected, onClose]);
  const visible = wallets.filter((w) => w.readyState === "Installed" || w.readyState === "Loadable");
  return (
    <>
        <div className="sheet__grip" />
        <button className="sheet-close" aria-label={lang === "pl" ? "Zamknij" : "Close"} onClick={onClose}>×</button>
        <Brand />
        <h3>{t("gateTitle")}</h3>
        <p className="muted" style={{ margin: "0 0 16px", fontSize: 14 }}>{IS_TEST ? t("demoNote") : t("gateFine")}</p>
        <div className="list">
          {visible.map((w) => (
            <button key={w.adapter.name} className="list-item" disabled={connecting}
              onClick={() => { sound("select"); select(w.adapter.name); setPicked(w.adapter.name); }}>
              <img src={w.adapter.icon} alt="" width={36} height={36} style={{ borderRadius: 10 }} />
              <span className="grow" style={{ fontWeight: 650 }}>{w.adapter.name === "Burner Wallet" ? t("burner") : w.adapter.name}</span>
              <span className="muted" style={{ fontSize: 13 }}>{w.readyState === "Installed" ? t("detected") : t("local")}</span>
            </button>
          ))}
          {visible.length === 0 && (
            <a className="list-item" href="https://phantom.com/download" target="_blank" rel="noreferrer">
              <Wallet /> <span className="grow">Phantom</span> <span className="muted" style={{ fontSize: 13 }}>{t("install")}</span>
            </a>
          )}
        </div>
    </>
  );
}

/** Kept for the pages that still wrap their content; the real guard lives in Shell. */
export function ConnectGate({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

/**
 * /app is only reachable with a connected wallet. While the adapter is still restoring a remembered wallet
 * nothing is drawn; with no wallet the visitor goes back to the landing, where the wallet sheet opens.
 */
function useWalletGate(): "ready" | "wait" {
  const { publicKey, wallet, connecting } = useWallet();
  const router = useRouter();
  const [grace, setGrace] = useState(true);
  useEffect(() => {
    const id = setTimeout(() => setGrace(false), wallet ? 2500 : 600);
    return () => clearTimeout(id);
  }, [wallet]);
  const gone = !publicKey && !connecting && !grace;
  useEffect(() => { if (gone) router.replace(connectUrl(location.pathname + location.search)); }, [gone, router]);
  return publicKey ? "ready" : "wait";
}

/** Pages other than home need a protected balance; without one, home shows the onboarding. */
export function useVaultOrHome(loading: boolean, hasVault: boolean) {
  const router = useRouter();
  const missing = !loading && !hasVault;
  useEffect(() => { if (missing) router.replace("/app"); }, [missing, router]);
  return !loading && hasVault;
}
