import { DECISION_COPY, HYPOTHESIS_COPY, type Decision, type Hypothesis, type RadioLine } from "@airlock/shared";
import type { Lang } from "@airlock/shared/copy";

// Existing evidence files contain the original English condition, not its ID.
// Localize the presentation only. The signed evidence and its hash stay intact.
const conditions = new Map<string, string>([
  ["All history calls returned 200","Wszystkie zapytania o historię zakończyły się kodem 200"],
  ["History is not behind the chain (freshness canary)","Historia jest tak aktualna jak sama sieć"],
  ["Ordinary behaviour in the wallet history","Historia portfela wskazuje na typową aktywność"],
  ["Address younger than 14 days (history and RPC)","Adres ma mniej niż 14 dni według historii i RPC"],
  // sentences on cards made while CoinGecko was the only source
  ["All CoinGecko calls returned 200","Wszystkie zapytania do CoinGecko zakończyły się kodem 200"],
  ["Pagination finished within budget","Pobrano wszystkie strony w ramach limitu zapytań"],
  ["CoinGecko is not behind RPC (freshness canary)","Dane CoinGecko są co najmniej tak aktualne jak dane RPC"],
  ["Balances refreshed < 15 min ago","Salda odświeżono mniej niż 15 min temu"],
  ["Complete data and not a withdrawal to yourself","Dane są kompletne i nie jest to wypłata na własny adres"],
  ["Address active for at least 90 days","Adres jest aktywny od co najmniej 90 dni"],
  ["Ordinary behaviour in CoinGecko data","Dane CoinGecko wskazują na typową aktywność"],
  ["Few first-time senders in 7 days and no sweeping","Niewielu nowych nadawców w ciągu 7 dni i brak szybkich wypłat"],
  ["Continuity with the known contact address","Widać powiązanie ze znanym adresem kontaktu"],
  ["No sudden change of rhythm on an old address","Brak nagłej zmiany aktywności na starszym adresie"],
  ["Complete data, sent to a person, window still open","Dane są kompletne, odbiorcą jest osoba, a okres ochrony trwa"],
  ["Address younger than 14 days (CoinGecko and RPC)","Adres ma mniej niż 14 dni według CoinGecko i RPC"],
  ["≥5 different people paid in 24 h, ≥80% for the first time","Wpłaty od co najmniej 5 osób w ciągu doby, w tym co najmniej 80% po raz pierwszy"],
  ["Each payment swept ≥90%, median under 30 min","Dalej przesłano co najmniej 90% każdej wpłaty, a mediana czasu to mniej niż 30 min"],
  ["Balance under $20","Saldo poniżej 20 USD"],
  ["Sweeps to ≤2 addresses, none exchange-sized","Środki trafiają na najwyżej 2 adresy, żaden nie ma skali giełdy"],
  ["Sweep destination itself forwards funds or is fed by fresh addresses","Adres docelowy przesyła środki dalej lub otrzymuje je z nowych adresów"],
  ["Rules 1–7 held in two evaluations ≥10 min apart","Warunki 1–7 spełniono dwukrotnie w odstępie co najmniej 10 min"],
  ["The whole history speaks for an ordinary person who still uses the address","Cała historia wskazuje na zwykłą osobę, która nadal używa adresu"],
  // signs: packages/shared/src/signs.ts
  ["People handed over several tokens at once and got nothing","Oddano mu kilka tokenów naraz i nic nie dostano w zamian"],
  ["Its first and last characters copy an address that others really pay","Początek i koniec adresu naśladują inny, prawdziwie używany adres"],
  ["Sends crumbs to strangers","Rozsyła obcym groszowe kwoty"],
  ["Hardly ever pays anyone back","Prawie nikomu nic nie odsyła"],
  ["Most people paid it only once","Większość osób zapłaciła tu tylko raz"],
  ["Keeps nothing of what it receives","Nie zostawia sobie nic z wpłat"],
  ["Used for less than a week","Używany krócej niż tydzień"],
  ["Used for less than two months","Używany krócej niż dwa miesiące"],
  ["Used for more than a year","Używany dłużej niż rok"],
  ["Sends the money on within a day","W ciągu doby wysyła pieniądze dalej"],
  ["Passes nearly everything to one address","Prawie wszystko przekazuje na jeden adres"],
  ["Has never paid anyone","Nigdy nikomu nie zapłacił"],
  ["Many different people pay it, few get anything back","Płaci mu wiele osób, mało która coś dostaje z powrotem"],
  ["Trades tokens like an ordinary user","Wymienia tokeny jak zwykły użytkownik"],
  ["The same people pay it again and again","Te same osoby płacą tu wielokrotnie"],
  ["Pays many different addresses","Płaci na wiele różnych adresów"],
  ["Is not paid the way ordinary people are","Dostaje wpłaty inaczej niż zwykłe osoby"],
  ["Is paid the way ordinary people are","Dostaje wpłaty tak jak zwykłe osoby"],
  ["Is not used the way people use a wallet","Nie jest używany tak, jak ludzie używają portfela"],
  ["Is used the way people use a wallet","Jest używany tak, jak ludzie używają portfela"],
  ["Hardly ever trades tokens","Prawie nie wymienia tokenów"],
  ["Keeps part of what it receives","Zostawia sobie część wpłat"],
  ["Moves unusual amounts","Obraca nietypowymi kwotami"],
  ["Moves ordinary amounts","Obraca zwyczajnymi kwotami"],
  ["Has sent very small amounts to others","Wysyłał innym groszowe kwoty"],
  ["Pays back the people who pay it","Odsyła pieniądze tym, którzy mu płacą"],
]);

// The rules are written as what should be true. A rule that failed needs its own sentence, or a brand-new
// address reads "Address active for at least 90 days". `detail`: whether the figures help the reader.
const failed: Record<string, { en: string; pl: string; detail?: boolean }> = {
  "Address active for at least 90 days": { en: "Less than 90 days of known history", pl: "Mniej niż 90 dni znanej historii" },
  "Ordinary behaviour in the wallet history": { en: "Too little ordinary activity to judge by", pl: "Za mało zwyczajnej aktywności, żeby ją ocenić", detail: true },
  "Ordinary behaviour in CoinGecko data": { en: "Too little ordinary activity to judge by", pl: "Za mało zwyczajnej aktywności, żeby ją ocenić", detail: true },
  "Few first-time senders in 7 days and no sweeping": { en: "Many first-time senders, or money passed on quickly", pl: "Wielu nowych nadawców albo pieniądze szybko idą dalej", detail: true },
  "Continuity with the known contact address": { en: "No link to the known address of this person", pl: "Brak powiązania ze znanym adresem tej osoby" },
  "No sudden change of rhythm on an old address": { en: "An old address that suddenly behaves differently", pl: "Stary adres, który nagle zachowuje się inaczej" },
  "All history calls returned 200": { en: "Part of the history couldn’t be read", pl: "Nie udało się odczytać części historii" },
  "Pagination finished within budget": { en: "The history is too long to read in full", pl: "Historia jest zbyt długa, żeby odczytać ją w całości" },
  "History is not behind the chain (freshness canary)": { en: "The history is out of date", pl: "Historia jest nieaktualna" },
  "The whole history speaks for an ordinary person who still uses the address": { en: "The history doesn’t clearly show an ordinary person who still uses the address", pl: "Historia nie wskazuje wyraźnie na zwykłą osobę, która nadal używa adresu" },
  "Balances refreshed < 15 min ago": { en: "The balances are out of date", pl: "Salda są nieaktualne" },
};

export function conditionText(text: string, lang: Lang, pass = true): string | null {
  if (!pass) {
    const [label, detail] = text.split(" — ");
    const f = failed[label!];
    if (f) {
      if (!f.detail || !detail) return f[lang];
      return `${f[lang]} — ${lang === "en" ? detail : conditionText(text, lang)?.split(" — ")[1] ?? detail}`;
    }
  }
  if (lang === "en") return text;
  const [label, detail] = text.split(" — ");
  const translated = conditions.get(label!);
  if (!translated) return null;
  if (!detail) return translated;
  const localized = detail.replaceAll("n/a", "brak danych")
    .replace(/^(\S+) left of (\S+)$/, "zostało $1 z $2").replace(/^(\d+) payments from (\d+)$/, "wpłaty: $1, osoby: $2")
    .replace(/^(\d+) (?:person|people)$/, "osoby: $1").replace(/^(\d+) transfers$/, "przelewy: $1").replace(/^(\d+) payments received$/, "otrzymane wpłaty: $1").replace(/^(\d+) swaps$/, "wymiany: $1").replace(/^(\d+) transactions in (.+)$/, "transakcje: $1, czas: $2").replace(/^usually (\S+) in$/, "zwykle wpływa $1")
    .replace(/^(\d+) of (\d+) payers$/, "$1 z $2 nadawców").replace("less than a day", "mniej niż dzień")
    .replaceAll("returning payers", "powracających nadawców")
    .replaceAll("active days", "dni aktywności").replaceAll("history ", "historia ").replaceAll("balance", "saldo")
    .replaceAll("first-time senders in 7 d", "nowych nadawców w ciągu 7 dni")
    .replaceAll("median sweep", "mediana czasu do wypłaty").replaceAll("median ", "mediana ")
    .replaceAll("payers", "nadawców").replaceAll("first-time", "po raz pierwszy")
    .replaceAll("destination(s)", "adresów docelowych")
    .replace(/(\d)\.(\d)/g, "$1,$2").replace(/(\d+) d\b/g, (_, n) => n === "1" ? "1 dzień" : n + " dni");
  return translated + " — " + localized;
}

const advice: Record<Decision, string> = {
  refund: "Zanim ponownie wyślesz środki, zadzwoń do odbiorcy.",
  refund_pending: "Widać silne sygnały ostrzegawcze. Możesz jeszcze cofnąć przelew.",
  extend_max: "Dane są niepełne. Obowiązuje pełny czas ochrony.",
  max: "Brak podstaw do skrócenia ochrony. Jeśli nie rozpoznajesz odbiorcy, zadzwoń do niego.",
  half: "Historia portfela wygląda typowo. Czas oczekiwania został skrócony.",
  shorten_floor: "Historia portfela wygląda typowo. Wybrano najkrótszy czas oczekiwania.",
};

export function reportTitle(original: string, decision: Decision | null, lang: Lang) {
  // the rule tag ("S 6/6", "R1 3/4") is for the evidence file, not for the reader
  if (lang === "en") return original.replace(/\s*·?\s*(?:(?:R1|S) \d+\/\d+|default: max|D: incomplete data)$/, "");
  const hypothesis = Object.values(HYPOTHESIS_COPY).find(h => original.includes(h.en));
  return [decision ? DECISION_COPY[decision].pl : "Wynik sprawdzenia", hypothesis?.pl].filter(Boolean).join(" · ");
}

export function reportAdvice(original: string, decision: Decision | null, lang: Lang) {
  if (lang === "pl" && original.startsWith("This address behaves like the ones used in scams")) return "Ten adres zachowuje się jak adresy oszustów. Cofnij przelew, chyba że znasz właściciela i potwierdzisz z nim adres w rozmowie.";
  if (lang === "pl" && original.startsWith("Nothing here shows an ordinary person")) return "Nic tu nie wskazuje na zwykłą osobę. Zanim puścisz pieniądze dalej, potwierdź adres z właścicielem w rozmowie.";
  return lang === "en" ? original : decision ? advice[decision] : "Sprawdź szczegóły decyzji agenta.";
}

const tools: Record<string, string> = {
  recent: "Przelewy z ostatnich 7 dni", inflow24: "Wpłaty z ostatniej doby", outflow24: "Wypłaty z ostatniej doby",
  history: "Historia przelewów", age_probe: "Wiek portfela", balances: "Salda portfela",
  trades: "Transakcje z ostatniej doby", hub: "Adres docelowy", hub_feeders: "Wiek adresów zasilających",
  life: "Cała historia adresu", exit: "Dokąd trafiają pieniądze", imitation: "Podobieństwo do innych adresów",
  contact_check: "Powiązanie ze znanym kontaktem", rpc_age: "Wiek adresu według RPC", fresh_canary: "Aktualność danych",
};

/** The agent writes raw figures ("balance $0.945477162552407"); show at most two decimals. */
export const tidyNumbers = (text: string) => text.replace(/(\d+)([.,])(\d{3,})/g, (_, i: string, sep: string, d: string) =>
  String(Number(Number(`${i}.${d}`).toFixed(2))).replace(".", sep));

export function radioText(line: RadioLine, lang: Lang) {
  // lines stored before the rename still say "flight"
  if (lang === "en") return line.text.replace(/^New flight: (\S+) →/, "New transfer: $1 USDC →").replace("Flight is no longer in the air", "Transfer is no longer on the way").replace(/ — evidence [0-9a-f]+…$/, "");
  const { kind, meta, text } = line;
  if (kind === "decision") {
    const d = DECISION_COPY[meta?.decision as Decision];
    const h = HYPOTHESIS_COPY[meta?.hypothesis as Hypothesis];
    return [d?.pl ?? "Zapisano decyzję agenta", h?.pl].filter(Boolean).join(" · ");
  }
  if (kind === "call") {
    const action = tools[String(meta?.tool)] ?? "Sprawdzenie danych";
    if (meta?.error || /RPC error|HTTP (?!200)/.test(text)) return action + " — błąd pobierania danych";
    const count = text.match(/(\d+) (?:rows|trades)/)?.[1];
    return count ? action + " — liczba wyników: " + count : action;
  }
  if (kind === "tx") {
    const action = { memo: "Zapisano dowód na Solanie", refund: /wallet/.test(text) ? "Środki wróciły do Twojego portfela" : "Środki wróciły do Airlock", shorten: "Skrócono czas ochrony", extend: "Wydłużono czas ochrony" }[String(meta?.action)];
    return [action ?? "Zapisano transakcję", text.match(/\d\d:\d\d:\d\d UTC/)?.[0], String(meta?.sig ?? "").slice(0,8)].filter(Boolean).join(" · ");
  }
  if (kind === "error") {
    if (/no longer (in the air|on the way)/i.test(text)) return "Przelew nie jest już w drodze.";
    if (/^Release failed/.test(text)) return "Nie udało się doręczyć przelewu. Kolejna próba nastąpi automatycznie.";
    if (/uses another agent/.test(text)) return "To konto Airlock ma innego agenta.";
    if (/off-chain only/.test(text)) return "Decyzję zapisano tylko poza siecią Solana. Sprawdź klucz agenta.";
    if (/fixed plan/.test(text)) return "Agent kontynuuje sprawdzanie według stałego planu.";
    if (/Transaction failed/.test(text)) return "Transakcja agenta nie powiodła się.";
    if (/evidence file/.test(text)) return "Nie udało się zapisać dowodów.";
    return "Nie udało się ukończyć sprawdzenia.";
  }
  if (/still on the way/.test(text)) return "Przelew nadal jest w drodze: pieniądze nie opuściły jeszcze Airlock.";
  if (/^The account of this transfer is closed/.test(text)) return "Konto przelewu jest zamknięte. Szukam transakcji, która je zamknęła.";
  if (text.startsWith("No transaction:")) return "Agent nie wysłał transakcji.";
  if (/^Re-check/.test(text)) return "Ponowne sprawdzenie odbiorcy.";
  if (/^Investigat/.test(text)) return "Rozpoczęto sprawdzanie portfela odbiorcy.";
  return "Notatka agenta";
}

/**
 * One Solana transaction from the log, said plainly. The signature is shown separately as a Solscan link,
 * and a new arrival time is given in the reader's own clock, not UTC.
 */
export function txText(line: RadioLine, lang: Lang, clock: (ts: number) => string): string {
  const pl = lang === "pl";
  const { meta, text } = line;
  let action = String(meta?.action ?? "");
  if (!action) {
    if (/Landed|delivered/i.test(text)) action = "release";
    else if (/Cancelled/i.test(text)) action = "cancel";
    else if (/Turned back|Refunded/i.test(text)) action = "refund";
  }
  const at = text.match(/(\d\d):(\d\d):(\d\d) UTC/);
  let when = "";
  if (at) {
    const d = new Date(line.ts * 1000);
    d.setUTCHours(Number(at[1]), Number(at[2]), Number(at[3]), 0);
    if (d.getTime() < line.ts * 1000 - 12 * 3600e3) d.setUTCDate(d.getUTCDate() + 1);
    when = clock(Math.floor(d.getTime() / 1000));
  }
  const home = /sender's wallet/.test(text); // paid through a protected address
  switch (action) {
    case "release": return pl ? "Doręczono odbiorcy" : "Delivered to the recipient";
    case "cancel": return home ? (pl ? "Cofnięty przez nadawcę, pieniądze w portfelu" : "Cancelled by the sender, money back in the wallet") : pl ? "Cofnięty przez nadawcę, pieniądze w Airlock" : "Cancelled by the sender, money back in Airlock";
    case "refund": return home ? (pl ? "Agent odesłał pieniądze do portfela" : "The agent sent the money back to the wallet") : pl ? "Agent zwrócił pieniądze do Airlock" : "The agent returned the money to Airlock";
    case "shorten": return pl ? `Agent skrócił czas ochrony${when ? `: dotrze o ${when}` : ""}` : `The agent shortened the wait${when ? `: arrives at ${when}` : ""}`;
    case "extend": return pl ? `Agent wydłużył czas ochrony${when ? `: dotrze o ${when}` : ""}` : `The agent extended the wait${when ? `: arrives at ${when}` : ""}`;
    case "memo": return pl ? "Agent zapisał dowód decyzji" : "The agent saved proof of its decision";
    default: return pl ? "Transakcja" : "Transaction";
  }
}
