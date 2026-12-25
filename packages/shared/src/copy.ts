// UI vocabulary — one source for web, bot and CLI.
// Rule: plain money words for actions; flight only as a quiet hint in states (on the way, arrived, came back).

import type { Decision, FlightStatus, Hypothesis } from "./types.js";

export type Lang = "en" | "pl";

export const VOCAB = {
  en: {
    vault: "Airlock account", vaultSub: "Holds a transfer while the agent checks it",
    send: "Send", sendSub: "Send to anyone",
    deposit: "Add", depositSub: "Move SOL or tokens into Airlock",
    withdraw: "Withdraw", withdrawSub: "Back to your wallet (always the full protection time)",
    inAir: "On the way", inAirSub: "Still reversible",
    landed: "Arrived", landedSub: "Delivered to the recipient",
    returned: "Came back to you", returnedSub: "Back in Airlock",
    cancelled: "Cancelled", cancelledSub: "You cancelled it",
    window: "Protection time", windowSub: "How long the send stays reversible",
    floor: "Shortest", floorSub: "Minimum wait, even for people you trust",
    max: "Longest", maxSub: "Maximum wait — never longer",
    tower: "Agent", towerSub: "The AI agent that checks recipients",
    radio: "What the agent checks", radioSub: "Live, step by step",
    report: "Why this time", reportSub: "How the agent decided",
    blackBox: "Proof", blackBoxSub: "Evidence file, hash stored on Solana",
    arrivals: "Transfer status", arrivalsSub: "Public status for the recipient",
    radar: "Live check", radarSub: "How the agent would treat yesterday's real recipients",
    person: "A person", personSub: "Friend, family, freelancer",
    business: "A business", businessSub: "Shop, service, fundraiser — never auto-returned",
    turnBack: "Cancel", turnBackSub: "Send it back to Airlock",
    recheck: "Check again",
    flightPlan: "Limits", flightPlanSub: "Your boundaries — the agent can't cross them",
    boarding: "Open Airlock", trust: "The agent can only hold your send or return it to you. It can never send it anywhere else.",
    tagline: "Money sent to a stranger stays reversible exactly as long as the data says.",
  },
  pl: {
    vault: "Konto Airlock", vaultSub: "Trzyma przelew, gdy agent go sprawdza",
    send: "Wyślij", sendSub: "Wyślij komukolwiek",
    deposit: "Wpłać", depositSub: "Przenieś SOL lub tokeny do Airlock",
    withdraw: "Wypłać", withdrawSub: "Z powrotem do portfela (zawsze pełny czas ochrony)",
    inAir: "W drodze", inAirSub: "Wciąż możesz cofnąć",
    landed: "Dotarł", landedSub: "Odbiorca ma pieniądze",
    returned: "Wrócił do Ciebie", returnedSub: "Z powrotem w Airlock",
    cancelled: "Cofnięty", cancelledSub: "Cofnięty przez Ciebie",
    window: "Czas ochrony", windowSub: "Jak długo przelew da się cofnąć",
    floor: "Najkrócej", floorSub: "Minimum, nawet dla zaufanych osób",
    max: "Najdłużej", maxSub: "Maksimum — nigdy dłużej",
    tower: "Agent", towerSub: "Agent AI, który sprawdza odbiorców",
    radio: "Co sprawdza agent", radioSub: "Na żywo, krok po kroku",
    report: "Skąd ten czas", reportSub: "Jak zdecydował agent",
    blackBox: "Dowód", blackBoxSub: "Plik dowodów, hash zapisany na Solanie",
    arrivals: "Status przelewu", arrivalsSub: "Publiczny status dla odbiorcy",
    radar: "Test na żywo", radarSub: "Jak agent oceniłby wczorajszych prawdziwych odbiorców",
    person: "Osoba", personSub: "Rodzina, znajomi, freelancer",
    business: "Firma", businessSub: "Sklep, usługa, zbiórka — nigdy auto-zwrot",
    turnBack: "Cofnij", turnBackSub: "Wróci do Airlock",
    recheck: "Sprawdź ponownie",
    flightPlan: "Limity", flightPlanSub: "Twoje granice — agent ich nie przekroczy",
    boarding: "Otwórz Airlock", trust: "Agent może Twój przelew tylko przytrzymać albo oddać Tobie. Nigdy nie wyśle go nikomu innemu.",
    tagline: "Przelew do obcej osoby da się cofnąć dokładnie tak długo, jak każą dane.",
  },
} as const;

export const DECISION_COPY: Record<Decision, { en: string; pl: string; tone: "sky" | "good" | "warn" | "bad" }> = {
  shorten_floor: { en: "Arrives early", pl: "Dotrze wcześniej", tone: "good" },
  half: { en: "Shorter wait", pl: "Krótsze oczekiwanie", tone: "good" },
  max: { en: "Full protection time", pl: "Pełny czas ochrony", tone: "sky" },
  extend_max: { en: "Data incomplete — full time", pl: "Dane niepełne — pełny czas", tone: "warn" },
  refund_pending: { en: "Suspicious — second check pending", pl: "Podejrzany — czeka na drugie sprawdzenie", tone: "warn" },
  refund: { en: "Came back to you", pl: "Wrócił do Ciebie", tone: "bad" },
};

export const STATUS_COPY: Record<FlightStatus, { en: string; pl: string }> = {
  in_air: { en: "On the way", pl: "W drodze" },
  landed: { en: "Arrived", pl: "Dotarł" },
  returned: { en: "Returned to sender", pl: "Wrócił do nadawcy" },
  cancelled: { en: "Cancelled by sender", pl: "Cofnięty przez nadawcę" },
};

export const HYPOTHESIS_COPY: Record<Hypothesis, { en: string; pl: string }> = {
  H1_person_with_history: { en: "A person with an ordinary history", pl: "Osoba ze zwyczajną historią" },
  H2_shop_or_freelancer: { en: "Looks like a shop or freelancer", pl: "Wygląda na sklep lub freelancera" },
  H3_exchange_deposit: { en: "Looks like an exchange deposit account", pl: "Wygląda na konto na giełdzie" },
  H4_fresh_quiet: { en: "Brand-new address, no history", pl: "Nowy adres bez historii" },
  H5_flow_through_mule: { en: "Many new payers, everything forwarded on", pl: "Wielu nowych płatników, wszystko wypychane dalej" },
  H6_aggregating_mule: { en: "Collects strangers' money for one hub", pl: "Zbiera pieniądze obcych do jednego huba" },
  H7_old_address_new_rhythm: { en: "Old address, sudden new behaviour", pl: "Stary adres, nagła zmiana zachowania" },
  H8_not_this_contact: { en: "Not linked to your contact's known address", pl: "Brak związku ze znanym adresem kontaktu" },
  H9_takes_everything: { en: "Emptied several people's wallets", pl: "Zabierał ludziom wszystkie tokeny naraz" },
  H10_imitator: { en: "Sends crumbs to strangers to pass for someone else", pl: "Rozsyła grosze, żeby udawać cudzy adres" },
  H11_collects_from_strangers: { en: "Collects from strangers and never pays back", pl: "Zbiera pieniądze od obcych i nic nie oddaje" },
  H12_no_ordinary_life: { en: "Doesn't look like an ordinary person's wallet", pl: "Nie wygląda na portfel zwykłej osoby" },
  H13_large_service: { en: "Looks like an exchange or a large service", pl: "Wygląda na giełdę lub dużą usługę" },
  unknown: { en: "Not enough signal yet", pl: "Za mało sygnałów" },
};
