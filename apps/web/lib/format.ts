import type { Lang } from "@airlock/shared/copy";

const STABLE_SYMBOLS = new Set(["USDC", "USDT"]);
export const isStable = (symbol?: string) => !!symbol && STABLE_SYMBOLS.has(symbol);

export const short = (a?: string | null, n = 4) => (a ? `${a.slice(0, n)}…${a.slice(-n)}` : "");

function forLanguage(lang: Lang) {
  const locale = lang === "pl" ? "pl-PL" : "en-US";
  const amount = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" });
  const date = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const tokenFormats = new Map<number, Intl.NumberFormat>();
  const upTo = (digits: number) => {
    let f = tokenFormats.get(digits);
    if (!f) tokenFormats.set(digits, f = new Intl.NumberFormat(locale, { minimumFractionDigits: 0, maximumFractionDigits: digits }));
    return f;
  };
  return {
    usd: (x: number) => amount.format(x),
    /** A token amount: dollar coins with cents, anything else with as many digits as it needs (at most 6). */
    token: (x: number, t: { decimals: number; symbol?: string; stable?: boolean }) =>
      t.stable || isStable(t.symbol) ? amount.format(x) : upTo(Math.min(t.decimals, Math.abs(x) >= 1 ? 4 : 6)).format(x),
    clock: (ts: number) => time.format(ts * 1000),
    dateTime: (ts: number) => date.format(ts * 1000),
    decimal: lang === "pl" ? "," : ".",
    duration: (secs: number) => duration(secs, lang),
  };
}
export const formats = { en: forLanguage("en"), pl: forLanguage("pl") } satisfies Record<Lang, unknown>;

function duration(secs: number, lang: Lang): string {
  const hours = lang === "pl" ? "godz." : "h";
  const days = lang === "pl" ? (secs < 172800 ? "dzień" : "dni") : "d";
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ""}`;
  if (s < 86400) return `${Math.floor(s / 3600)} ${hours}${Math.floor((s % 3600) / 60) ? ` ${Math.floor((s % 3600) / 60)} min` : ""}`;
  return `${Math.floor(s / 86400)} ${days}${Math.floor((s % 86400) / 3600) ? ` ${Math.floor((s % 86400) / 3600)} ${hours}` : ""}`;
}

export function until(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(ts - now));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

/** Short "flight number" from a pending address, e.g. AL 7XK9 */
export const flightNo = (pending: string) => `#${pending.slice(0, 4).toUpperCase()}`;
