// Pure message building — no network, no grammY. Tested in test/format.test.mjs.
// Tone: plain money language; the flight is only a quiet hint ("w drodze", "dotarł", "wrócił do Ciebie").

import { createHash, timingSafeEqual } from "node:crypto";
import { DECISION_COPY, HYPOTHESIS_COPY, STATUS_COPY, VOCAB, type Lang } from "@airlock/shared/copy";
import type { Decision, Hypothesis, WarningLevel } from "@airlock/shared";

export type { Lang };
/** Always a plain link. A web_app button would make this a Mini App, and Telegram lets Mini Apps use only TON wallets. */
export type Button = { text: string; url: string };
export type Keyboard = { inline_keyboard: Button[][] };
export interface Message { text: string; reply_markup?: Keyboard }

export interface ChatRef { chatId: string; lang: Lang }

export interface DecisionNotify {
  type: "decision";
  pending: string; owner: string; recipient: string; amount: number; symbol?: string;
  decision: Decision; hypothesis?: Hypothesis | null; headline?: string | null; advice?: string | null;
  evidenceHash?: string | null; tx?: string | null; releaseTs?: number | null; label?: string | null;
  /** false = some of the recipient's data could not be loaded, so nothing may be concluded from what is missing */
  dataComplete?: boolean;
  /** what speaks against the address; holds even when the data is incomplete */
  warning?: WarningLevel;
  chats?: ChatRef[];
}
export interface StatusNotify {
  type: "landed" | "returned" | "cancelled";
  pending: string; owner: string; recipient: string; amount: number; symbol?: string; tx?: string | null; label?: string | null;
  /** paid through a protected address: the money came back to the wallet, not into Airlock */
  fromLane?: boolean;
  chats?: ChatRef[];
}
/** A payment to a protected address was noticed. The sender paid from another app, so this is the first they hear from us. */
export interface StartedNotify {
  type: "started";
  pending: string; owner: string; recipient: string; amount: number; symbol?: string; releaseTs?: number | null; label?: string | null;
  chats?: ChatRef[];
}
export type Notify = DecisionNotify | StatusNotify | StartedNotify;

export interface FlightLite { pending: string; recipient: string; amount: number; symbol?: string; releaseTs: number; createdTs?: number; status: string; label?: string | null }

// ------------------------------------------------------------------ small helpers

export const parseLang = (v: unknown): Lang | null => {
  const s = String(v ?? "").trim().toLowerCase();
  return s === "pl" || s === "en" ? s : null;
};
/** Telegram language_code → our language (Polish users get Polish, everyone else English). */
export const langFromTelegram = (code?: string | null): Lang => (code?.toLowerCase().startsWith("pl") ? "pl" : "en");

export const short = (a: string) => (a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a);

export const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const STABLES = new Set(["USDC", "USDT"]);

/** "400 USDC", "0,25 SOL". Notifications from before Airlock took other tokens carry no symbol: those were USDC. */
export function money(amount: number, lang: Lang, symbol = "USDC"): string {
  const n = Number.isFinite(amount) ? amount : 0;
  const digits = STABLES.has(symbol) ? 2 : Math.abs(n) >= 1 ? 4 : 6;
  const s = n.toLocaleString(lang === "pl" ? "pl-PL" : "en-US", { minimumFractionDigits: 0, maximumFractionDigits: digits });
  return `${s} ${symbol}`;
}

export function timeLeft(secs: number, lang: Lang): string {
  if (secs <= 0) return lang === "pl" ? "dociera teraz" : "arriving now";
  const mins = Math.ceil(secs / 60);
  const d = Math.floor(mins / 1440), h = Math.floor((mins % 1440) / 60), m = mins % 60;
  if (d) return h ? `${d} d ${h} h` : `${d} d`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

/** Constant-time check of the x-internal-secret header. An empty secret never matches. */
export function checkSecret(given: string | string[] | null | undefined, expected: string): boolean {
  const g = Array.isArray(given) ? given[0] : given;
  if (!g || !expected) return false;
  const h = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(h(g), h(expected));
}

// ------------------------------------------------------------------ buttons

/** Telegram rejects buttons that point at a private address (localhost, LAN): those can't be opened from a phone. */
export function isPublicUrl(url: string): boolean {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== "https:" && protocol !== "http:") return false;
    return !(hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")
      || /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.0\.0\.0$|\[?::1\]?$)/.test(hostname));
  } catch { return false; }
}

/** Drop buttons Telegram would refuse, so a local setup still delivers the message itself. */
export function keyboard(rows: Button[][]): Keyboard {
  return { inline_keyboard: rows.map((r) => r.filter((b) => isPublicUrl(b.url))).filter((r) => r.length > 0) };
}

export const linkButton = (text: string, url: string): Button => ({ text, url });

export const flightUrl = (webAppUrl: string, pending: string, cancel = false) =>
  `${webAppUrl.replace(/\/+$/, "")}/app/transfer/${pending}${cancel ? "?cancel=1" : ""}`;

const T = {
  pl: { view: "Zobacz przelew", cancel: "Cofnij przelew", left: "do cofnięcia jeszcze", noData: "Nie udało się pobrać wszystkich danych o odbiorcy", noFlights: "Nic nie jest teraz w drodze.", strong: "Ten adres zachowuje się jak adresy oszustów. Cofnij przelew, jeśli nie potwierdzisz go z właścicielem w rozmowie.", caution: "To nie wygląda na portfel zwykłej osoby. Potwierdź adres z właścicielem w rozmowie.", started: "Mam Twój przelew, sprawdzam odbiorcę", wallet: "Z powrotem w Twoim portfelu" },
  en: { view: "View transfer", cancel: "Cancel transfer", left: "reversible for", noData: "Some of the recipient's data could not be loaded", noFlights: "Nothing is on the way right now.", strong: "This address behaves like the ones used in scams. Cancel unless you confirm it with the owner by voice.", caution: "This doesn't look like an ordinary person's wallet. Confirm the address with the owner by voice.", started: "Got your payment, checking the recipient", wallet: "Back in your wallet" },
} as const;

/**
 * Which buttons a decision gets. The bot never signs and never offers "release now":
 * "Cancel" opens the transfer page where the owner signs the refund.
 * warn → cancel offered; bad (refund) → only while the agent's refund did not land on-chain (tx missing).
 */
export function decisionButtons(n: Pick<DecisionNotify, "pending" | "decision" | "tx" | "warning">, lang: Lang, webAppUrl: string): Keyboard {
  const tone = DECISION_COPY[n.decision]?.tone ?? "sky";
  const row: Button[] = [linkButton(T[lang].view, flightUrl(webAppUrl, n.pending))];
  const returned = n.decision === "refund" && !!n.tx;
  if (tone === "warn" || (tone === "bad" && !n.tx) || (!returned && (n.warning === "strong" || n.warning === "caution"))) row.push(linkButton(T[lang].cancel, flightUrl(webAppUrl, n.pending, true)));
  return keyboard([row]);
}

// ------------------------------------------------------------------ messages

const SYMBOL = { good: "✓", sky: "•", warn: "!", bad: "↩" } as const;

const who = (recipient: string, label?: string | null) => (label ? `${escapeHtml(label)} (${short(recipient)})` : short(recipient));

export function formatDecision(n: DecisionNotify, lang: Lang, webAppUrl: string, nowTs = Math.floor(Date.now() / 1000)): Message {
  const c = DECISION_COPY[n.decision];
  const warned = n.warning === "strong" || n.warning === "caution" ? n.warning : null;
  const lines = [`${warned === "strong" && c?.tone === "sky" ? SYMBOL.warn : SYMBOL[c?.tone ?? "sky"]} <b>${escapeHtml(c ? c[lang] : n.decision)}</b>`, `${money(n.amount, lang, n.symbol)} → ${who(n.recipient, n.label)}`];
  // the card headline is English; Polish chats get the hypothesis in Polish instead
  const reason = n.dataComplete === false && warned !== "strong" ? T[lang].noData : lang === "pl" && n.hypothesis && HYPOTHESIS_COPY[n.hypothesis] ? HYPOTHESIS_COPY[n.hypothesis].pl : n.headline;
  if (reason) lines.push(escapeHtml(reason));
  const stillInAir = n.decision !== "refund" || !n.tx;
  if (stillInAir && warned) lines.push(T[lang][warned]);
  if (stillInAir && n.releaseTs) lines.push(`${T[lang].left}: ${timeLeft(n.releaseTs - nowTs, lang)}`);
  return { text: lines.join("\n"), reply_markup: decisionButtons(n, lang, webAppUrl) };
}

export function formatStatus(n: StatusNotify, lang: Lang, webAppUrl: string): Message {
  const head = n.type === "landed" ? `✓ <b>${VOCAB[lang].landed}</b>` : n.type === "returned" ? `↩ <b>${VOCAB[lang].returned}</b>` : `↩ <b>${STATUS_COPY.cancelled[lang]}</b>`;
  const sub = n.type === "landed" ? VOCAB[lang].landedSub : n.fromLane ? T[lang].wallet : VOCAB[lang].returnedSub;
  return {
    text: [head, `${money(n.amount, lang, n.symbol)} → ${who(n.recipient, n.label)}`, sub].join("\n"),
    reply_markup: keyboard([[linkButton(T[lang].view, flightUrl(webAppUrl, n.pending))]]),
  };
}

export function formatStarted(n: StartedNotify, lang: Lang, webAppUrl: string, nowTs = Math.floor(Date.now() / 1000)): Message {
  const lines = [`${SYMBOL.sky} <b>${T[lang].started}</b>`, `${money(n.amount, lang, n.symbol)} → ${who(n.recipient, n.label)}`];
  if (n.releaseTs) lines.push(`${T[lang].left}: ${timeLeft(n.releaseTs - nowTs, lang)}`);
  return { text: lines.join("\n"), reply_markup: keyboard([[linkButton(T[lang].view, flightUrl(webAppUrl, n.pending)), linkButton(T[lang].cancel, flightUrl(webAppUrl, n.pending, true))]]) };
}

export function formatNotify(n: Notify, lang: Lang, webAppUrl: string, nowTs?: number): Message | null {
  if (n.type === "decision") return DECISION_COPY[n.decision] ? formatDecision(n, lang, webAppUrl, nowTs) : null;
  if (n.type === "started") return formatStarted(n, lang, webAppUrl, nowTs);
  if (n.type === "landed" || n.type === "returned" || n.type === "cancelled") return formatStatus(n, lang, webAppUrl);
  return null;
}

/** /status: in-flight transfers, newest first. */
export function formatFlights(list: FlightLite[], lang: Lang, nowTs = Math.floor(Date.now() / 1000)): string {
  const inAir = list.filter((f) => f.status === "in_air").sort((a, b) => (b.createdTs ?? 0) - (a.createdTs ?? 0));
  if (!inAir.length) return T[lang].noFlights;
  const head = `<b>${VOCAB[lang].inAir}</b> (${inAir.length})`;
  const rows = inAir.slice(0, 20).map((f) => `• ${money(f.amount, lang, f.symbol)} → ${who(f.recipient, f.label)} · ${T[lang].left} ${timeLeft(f.releaseTs - nowTs, lang)}`);
  return [head, ...rows].join("\n");
}

// ------------------------------------------------------------------ command texts

export const TEXT = {
  pl: {
    welcome: "Airlock chroni przelewy do obcych osób (SOL, USDC i inne tokeny): przez chwilę da się je cofnąć, a agent sprawdza historię portfela odbiorcy.\n\nŻeby dostawać tu powiadomienia, połącz Telegram w Airlock → Ustawienia.",
    linked: (o: string) => `Połączono z portfelem <code>${short(o)}</code>. Napiszę, gdy agent oceni przelew, gdy dotrze albo wróci do Ciebie.`,
    claimErr: { unknown: "Ten kod nie działa. Wygeneruj nowy w Airlock → Ustawienia.", used: "Ten kod był już użyty. Wygeneruj nowy w Airlock → Ustawienia.", expired: "Kod wygasł (ważny 15 minut). Wygeneruj nowy w Airlock → Ustawienia.", down: "Nie mogę teraz połączyć się z Airlock. Spróbuj za chwilę." },
    notLinked: "Ten czat nie jest połączony z żadnym portfelem. Połącz go w Airlock → Ustawienia.",
    unlinked: "Odłączono. Nie będę już wysyłać powiadomień.",
    langSet: "Język: polski.",
    langUsage: "Użycie: /lang pl albo /lang en",
    help: "/status — przelewy w drodze\n/unlink — odłącz ten czat\n/lang pl|en — język\n/help — pomoc\n\nBot tylko informuje. Nie podpisuje niczego za Ciebie — przelew cofasz w Airlock.",
    open: VOCAB.pl.boarding,
  },
  en: {
    welcome: "Airlock protects sends to strangers (SOL, USDC and other tokens): for a while they stay reversible, and an AI agent checks the recipient’s wallet history.\n\nTo get notifications here, link Telegram in Airlock → Settings.",
    linked: (o: string) => `Linked to wallet <code>${short(o)}</code>. I'll message you when the agent rates a send, when it arrives or comes back to you.`,
    claimErr: { unknown: "This code doesn't work. Create a new one in Airlock → Settings.", used: "This code was already used. Create a new one in Airlock → Settings.", expired: "The code expired (valid for 15 minutes). Create a new one in Airlock → Settings.", down: "Can't reach Airlock right now. Try again in a moment." },
    notLinked: "This chat isn't linked to a wallet. Link it in Airlock → Settings.",
    unlinked: "Unlinked. No more notifications here.",
    langSet: "Language: English.",
    langUsage: "Usage: /lang pl or /lang en",
    help: "/status — sends on the way\n/unlink — unlink this chat\n/lang pl|en — language\n/help — help\n\nThe bot only informs. It never signs anything for you — you cancel a send in Airlock.",
    open: VOCAB.en.boarding,
  },
} as const;

export const openAppKeyboard = (lang: Lang, webAppUrl: string): Keyboard => keyboard([[linkButton(TEXT[lang].open, `${webAppUrl.replace(/\/+$/, "")}/app`)]]);

/** /start payload: link codes are short alphanumerics from POST /telegram/link. */
export const isLinkCode = (s: string) => /^[A-Za-z0-9]{4,32}$/.test(s);
