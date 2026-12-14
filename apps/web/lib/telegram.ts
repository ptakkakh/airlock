import { useEffect } from "react";

// Telegram Mini App bridge. The same site runs in a browser, in Phantom's in-app browser and inside Telegram.

type TgWebApp = {
  ready: () => void;
  expand: () => void;
  colorScheme?: "light" | "dark";
  themeParams?: Record<string, string>;
  initData?: string;
  initDataUnsafe?: { user?: { id: number; language_code?: string }; start_param?: string };
  setHeaderColor?: (c: string) => void;
  setBackgroundColor?: (c: string) => void;
  BackButton?: { show: () => void; hide: () => void; onClick: (f: () => void) => void; offClick: (f: () => void) => void };
  HapticFeedback?: { impactOccurred: (s: "light" | "medium" | "heavy") => void; notificationOccurred: (s: "success" | "warning" | "error") => void };
  openLink?: (url: string) => void;
  MainButton?: {
    setParams: (p: { text?: string; is_active?: boolean; is_visible?: boolean; color?: string; text_color?: string }) => void;
    onClick: (f: () => void) => void; offClick: (f: () => void) => void;
    showProgress: (leaveActive?: boolean) => void; hideProgress: () => void; hide: () => void;
  };
  onEvent?: (e: string, f: () => void) => void;
};

export const tg = (): TgWebApp | null =>
  typeof window !== "undefined" && (window as any).Telegram?.WebApp?.initData ? (window as any).Telegram.WebApp : null;

export const inTelegram = () => tg() !== null;

/** One theme: the night sky. Daylight made text hard to read over the clouds, in Telegram too. */
export function applyTheme() {
  document.documentElement.dataset.theme = "dark";
}

export function initTelegram() {
  applyTheme();
  const app = tg();
  if (!app) return;
  app.ready();
  app.expand();
  document.documentElement.dataset.tg = "1";
  // Telegram paints its own header; match it to the night sky whatever the host's theme
  app.setHeaderColor?.("#0b1220");
  app.setBackgroundColor?.("#0b1220");
}

export function haptic(kind: "light" | "medium" | "success" | "warning" | "error" = "light") {
  const h = tg()?.HapticFeedback;
  if (!h) return;
  if (kind === "light" || kind === "medium") h.impactOccurred(kind);
  else h.notificationOccurred(kind);
}

/** Telegram deep-link param, e.g. t.me/bot/app?startapp=flight_<pending> */
export const startParam = () => tg()?.initDataUnsafe?.start_param ?? null;

/**
 * Inside Telegram the screen's one primary action moves to Telegram's own bottom button,
 * and the in-page button (marked .tg-hide) is hidden. Outside Telegram this does nothing.
 */
export function useMainButton(o: { text: string; onClick: () => void; disabled?: boolean; busy?: boolean; visible?: boolean }) {
  const { text, onClick, disabled = false, busy = false, visible = true } = o;
  useEffect(() => {
    const b = tg()?.MainButton;
    if (!b) return;
    b.setParams({ text, is_active: !disabled && !busy, is_visible: visible });
    if (busy) b.showProgress(false); else b.hideProgress();
    b.onClick(onClick);
    return () => b.offClick(onClick);
  }, [text, onClick, disabled, busy, visible]);
  useEffect(() => () => tg()?.MainButton?.hide(), []);
}
