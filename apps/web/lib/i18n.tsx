"use client";

import { CLUSTER } from "./config";
import { formats } from "./format";
import { sound, subscribeSound, soundEnabled, toggleSound } from "@/lib/sound";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import s from "@/app/landing.module.css";
import { VOCAB, type Lang } from "@airlock/shared/copy";

const UI = {
  en: {
    description: "Airlock checks the recipient while your transfer waits on Solana.",
    watchDemo: "Watch it work", demoCaption: "A test transfer: the check, early delivery and cancel",
    help: "How it works", tourClose: "Close", tourDone: "Done",
    tourBalanceT: "Your wallet", tourBalanceB: "The same SOL and tokens you see in Phantom. There is no separate balance to top up.",
    tourSendT: "Send with a wait", tourSendB: "One signature. The money waits on Solana while I check the recipient's history.",
    tourActivityT: "Every transfer", tourActivityB: "Until a protected transfer arrives, you can cancel it. Phantom transfers show up too, marked as unprotected.",
    tourPolicyT: "Your limits", tourPolicyB: "Saved on Solana. I can deliver sooner or hold longer, but never send the money anywhere else.",
    people: "Recipients", statusTrusted: "Trusted", statusKnown: "Known", statusNew: "New", statusBlocked: "Blocked",
    groupTrusted: "You trust", groupOther: "They wait first", groupBlocked: "Blocked",
    arrivedCount: "Transfers arrived", cameBackCount: "Came back to you", lastTransfer: "Last transfer", nothingArrived: "Nothing has arrived here yet",
    nobodyYet: "Nobody here yet.", nobodyYetSub: "Everyone you send to appears here, and you decide whom to trust.",
    addAddress: "Add an address", addToList: "Add to the list", nameThis: "Name this recipient", copyAddress: "Copy address", removeFromList: "Remove from the list",
    meansTrusted: "You trust this address. Transfers within your limit go straight away and can’t be cancelled.",
    meansKnown: "A transfer has already arrived here. The next one still waits until you decide to trust the address.",
    meansNew: "Transfers here wait, and you can cancel them. You can trust the address once the first one arrives.",
    meansBlocked: "Airlock won’t send anything to this address.",
    trustThis: "Trust this address", trustYes: "Yes, I trust it", trustNo: "Not now", untrust: "Stop trusting", block: "Block", unblock: "Unblock",
    trustQuestion: "Up to {limit} a day will go here straight away, and you won’t be able to cancel it. Make sure this really is the person’s address, best by voice.",
    trustQuestionOff: "Your limit for instant transfers is off, so money will still wait until you raise it. Make sure this really is the person’s address, best by voice.",
    checkNow: "See what the agent knows about this address", nextTimeInstant: "Sending here again? Trusted recipients get the money straight away.", neverAgain: "Something wrong with this address?",
    instantLimit: "Limit for instant transfers", instantLimitSub: "For each trusted recipient, per day. Anything above it waits, and you can cancel it.", limitOff: "Off",
    listLivesHere: "This list is saved only in this browser. On another device you start with an empty one.", listNotSaved: "This browser didn’t let me save the change. Nothing has changed.",
    savedPeople: "Your recipients", orNewAddress: "Or a new address", blockedCant: "You blocked this address. Unblock it in Recipients if you want to send here.",
    lookalikeTitle: "This is a different address than {name}", lookalikeBody: "Only the beginning and end match. Scammers make such addresses on purpose. Marked characters differ:", lookalikeAck: "I know it’s a different address, and I want to send here",
    goesNow: "Goes straight away", goesNowSub: "You trust this address, so the money won’t wait. You can’t cancel this transfer.", waitInstead: "Hold it anyway, so I can cancel", sendNowInstead: "Send straight away",
    whyLimit: "This is over your daily limit for this recipient, so it waits.", whyPrice: "I don’t know the dollar value of this token, so the transfer waits.", whyFunds: "Part of the money is in Airlock, so the transfer waits.", whyWarning: "You trust this address, but the agent sees warning signs, so the transfer waits.", whyOff: "Instant transfers are off, so this one waits.",
    signNow: "Sign and send now", sentNow: "Sent", sentNowNote: "The money is in the recipient’s wallet.", done: "Done", instantChip: "Straight away, trusted", tourPeopleT: "Whom you trust", tourPeopleB: "Everyone you send to. Trusted ones get the money straight away, blocked ones get nothing.",
    sourceText: "Original text (English)", checkPassed: "Check passed", checkFailed: "Check failed", powered: "Powered by",
    cancelledSignature: "Signature cancelled.",
    walletMissing: "Connect your wallet first.",
    networkMismatch: "Check the network in your wallet. Switch to {network} and try again.",
    expired: "The transaction didn’t reach {network}. Check the network and sign again within a minute.",
    failed: "Couldn’t complete this action. Check the current status before trying again.",
    rpcUnavailable: "Couldn’t reach the service. Check your connection.",
    tooMany: "Too many requests. Try again later.",
    insufficientSol: "Not enough SOL to pay the network fee.",
    checkTitle: "Recipient check", checking: "Checking the recipient…", checkUnavailable: "The check isn’t available right now. I’ll check the recipient while the money waits.",
    checkOrdinary: "Ordinary history. The transfer can arrive sooner.", checkUnknown: "Nothing here shortens the wait. If you don’t recognise this address, call the recipient.", checkIncomplete: "I couldn’t collect all the data. The transfer will wait the full time.", checkWarning: "Strong warning signs. Don’t send before you have talked to this person.", checkCaution: "This doesn’t look like an ordinary person’s wallet. Confirm the address with the owner by voice before you send.",
    returnedWallet: "Back in your wallet", turnBackConfirmWallet: "Cancel this send? The money goes straight back to your wallet.",
    noSign: "This wallet can’t sign messages.",
    detailsSign: "Sign once more in your wallet to save the recipient’s details. It’s free.",
    detailsFailed: "The recipient’s details weren’t saved. The transfer is on the way without them.",
    detailsRetry: "Save them",
    contactInvalid: "This isn’t a Solana address.",
    contactSame: "Same as the recipient. Enter an earlier address of this person or leave it empty.",
    modelSaved: "Saved. The next check will use these settings.",
    badKey: "Check your OpenRouter key.",
    badModel: "Check your OpenRouter model ID.",
    BadSettings: "Check the protection limits.",
    ZeroAmount: "Enter an amount above zero.",
    BadKind: "Choose a recipient type.",
    InsufficientFunds: "Insufficient funds.",
    UnsupportedToken: "Airlock supports SOL and standard SPL tokens. This one uses Token-2022, which it can’t protect.",
    AmountTooSmall: "A SOL send must be at least 0.001 SOL.",
    BadRecipientAccount: "The recipient’s token account doesn’t match.",
    BadRecipient: "Check the recipient address.",
    WindowClosed: "The protection period has ended.",
    SelfWithdrawal: "This action is unavailable for withdrawals to yourself.",
    BadTs: "The delivery time is invalid.",
    NoEvidence: "Supporting evidence is missing.",
    Unauthorized: "This wallet is not authorized for this action.",
    NotAPerson: "This action is only available for transfers to individuals.",
    TooEarly: "It’s too early for this action.",
    Overflow: "The value is outside the supported range.",
    deleteDigit: "Delete digit", transaction: "Transaction", requests: "Requests", requesting: "Requesting test USDC…",
    departed: "Sent", landsIn: "Arrives in", landed: "Arrived", connect: "Connect wallet", disconnect: "Disconnect",
    balanceIn: "protected", flights: "Transfers", noFlights: "No transfers yet.", history: "History",
    amount: "Amount", next: "Continue", recipient: "Recipient", address: "Solana address", label: "Name (optional)",
    labelPh: "e.g. Mom, Brother, Landlord", whoIsIt: "Who are you paying?", review: "Review",
    from: "From", to: "To", windowRange: "Protection time", tower: "Agent", earlyIfHonest: "shorter if the data shows an ordinary history",
    signTakeoff: "Sign and send", signing: "Waiting for your signature…", tookOff: "On the way", sentNote: "The agent is checking the recipient now. Until it arrives, you can cancel it with one tap.", viewFlight: "Follow the transfer",
    noVault: "Protection is not on yet", noVaultSub: "Choose once the shortest and longest time a send to a stranger may wait before it arrives.",
    createVault: "Turn on protection", refuelAmount: "How much to move into your protected balance?", refuelGo: "Add",
    insufficient: "Not enough in your wallet", insufficientParked: "That is more than came back to Airlock", walletBal: "Wallet", walletBalance: "Wallet balance", onTheWay: "On the way", parked: "Back in Airlock:", moveToWallet: "Move to wallet", sendProtected: "Send protected", faucetDone: "Test USDC is on its way to your wallet.", availableToSend: "Available", fromWalletNote: "The money comes from your wallet in the same signature.", liveTower: "Agent is online", workerOff: "Agent offline — the send still waits the full protection time and can be cancelled.", onChain: "On Solana", onChainSub: "Every step is a public transaction", agentSteps: "All agent steps",
    evidence: "Evidence", onchain: "On-chain hash", openSolscan: "Open in Solscan", copyLink: "Copy status link", copied: "Copied",
    recipientView: "This page is for the recipient — no wallet needed.", willLand: "Arrives at", nothingToDo: "Nothing to do: it arrives automatically.", asset: "What you send", valueMayChange: "The dollar value may change before the transfer arrives. The number of tokens stays the same.", solReserve: "A little SOL stays in your wallet for network fees.", minSol: "Minimum 0.001 SOL", yourTokens: "Your tokens", approxUsd: "about",
    landedAt: "Arrived at", returnedAt: "Returned to the sender", flightNo: "Transfer", status: "Status", amountCol: "Amount",
    settings: "Limits", agentKey: "Agent key", guardKey: "Telegram cancel key", revoke: "Revoke now", revoked: "Revoked",
    linkTelegram: "Link Telegram", linkTelegramSub: "Get alerts on your phone and cancel a send with one tap.",
    seconds: "s", minutes: "min", hours: "h", days: "d", demoNote: "Test network. The SOL and tokens here aren’t real.", turnBackConfirm: "Cancel this send? The money goes back to Airlock, and you can move it to your wallet.", turnBackYes: "Yes, cancel", turnBackKeep: "Keep it",
    radarEmpty: "No recipients sampled yet.", recipients: "recipients", early: "Arrives early", halfW: "Shorter wait", full: "Full time", wouldReturn: "Would be returned",
    fullWindowNote: "Withdrawals to yourself always take the longest time.", landingNote: "arrives", person: "Person", business: "Business",
    back: "Back", maxBtn: "Max", tabHome: "Balance", enter: "Open", hello: "Hello", gateTitle: "Connect your wallet", gateCancel: "you can still cancel", gateFine: "One wallet is one account, with its own limits.",
    contactLabel: "Known address of this person (optional)", contactPh: "Their earlier address, if you have one", notFound: "Transfer not found.", testUsdc: "Get test USDC", burner: "Test wallet (local)", fixedNote: "Limits are fixed on-chain. To change them, set up protection again with a new wallet.", guardNote: "It can only send a transfer back to Airlock. A stolen bot can at most give you your money back.", agentCol: "Agent", detected: "Detected", local: "Local", install: "Install", openBot: "Open the bot", cancelHint: "You came here to cancel this transfer. Tap Cancel and sign. The money comes back to Airlock, and you can move it to your wallet.",
  },
  pl: {
    description: "Airlock sprawdza odbiorcę, gdy przelew czeka na doręczenie w sieci Solana.",
    watchDemo: "Zobacz, jak działa", demoCaption: "Przelew testowy: sprawdzenie, wcześniejsze doręczenie i cofnięcie",
    help: "Jak to działa", tourClose: "Zamknij", tourDone: "Gotowe",
    tourBalanceT: "Twój portfel", tourBalanceB: "Te same SOL i tokeny, które widzisz w Phantomie. Nie ma osobnego salda do zasilania.",
    tourSendT: "Przelew z czekaniem", tourSendB: "Jeden podpis. Pieniądze czekają na Solanie, a ja sprawdzam historię odbiorcy.",
    tourActivityT: "Każdy przelew", tourActivityB: "Dopóki przelew z ochroną nie dotrze, możesz go cofnąć. Przelewy z Phantoma też tu są, oznaczone jako bez ochrony.",
    tourPolicyT: "Twoje limity", tourPolicyB: "Zapisane na Solanie. Mogę doręczyć szybciej albo trzymać dłużej, ale nigdy nie wyślę pieniędzy nigdzie indziej.",
    people: "Odbiorcy", statusTrusted: "Zaufany", statusKnown: "Znany", statusNew: "Nowy", statusBlocked: "Zablokowany",
    groupTrusted: "Ufasz im", groupOther: "Najpierw czekają", groupBlocked: "Zablokowani",
    arrivedCount: "Dotarło przelewów", cameBackCount: "Wróciło do Ciebie", lastTransfer: "Ostatni przelew", nothingArrived: "Nic tu jeszcze nie dotarło",
    nobodyYet: "Jeszcze nikogo tu nie ma.", nobodyYetSub: "Pojawi się tu każdy, komu wyślesz pieniądze. Ty decydujesz, komu ufasz.",
    addAddress: "Dodaj adres", addToList: "Dodaj do listy", nameThis: "Nazwij odbiorcę", copyAddress: "Kopiuj adres", removeFromList: "Usuń z listy",
    meansTrusted: "Ufasz temu adresowi. Przelewy w ramach limitu idą od razu i nie da się ich cofnąć.",
    meansKnown: "Przelew już tu dotarł. Następny też poczeka, dopóki nie zdecydujesz, że ufasz temu adresowi.",
    meansNew: "Przelewy tutaj czekają i możesz je cofnąć. Zaufasz temu adresowi, gdy dotrze pierwszy z nich.",
    meansBlocked: "Airlock nic nie wyśle na ten adres.",
    trustThis: "Ufam temu adresowi", trustYes: "Tak, ufam", trustNo: "Nie teraz", untrust: "Cofnij zaufanie", block: "Zablokuj", unblock: "Odblokuj",
    trustQuestion: "Do {limit} na dobę pójdzie tu od razu i tego nie cofniesz. Upewnij się, że to naprawdę adres tej osoby, najlepiej głosem.",
    trustQuestionOff: "Limit przelewów od razu jest wyłączony, więc pieniądze nadal poczekają, dopóki go nie podniesiesz. Upewnij się, że to naprawdę adres tej osoby, najlepiej głosem.",
    checkNow: "Zobacz, co agent wie o tym adresie", nextTimeInstant: "Wyślesz tu znowu? Zaufani odbiorcy dostają pieniądze od razu.", neverAgain: "Coś nie tak z tym adresem?",
    instantLimit: "Limit przelewów od razu", instantLimitSub: "Dla każdego zaufanego odbiorcy, na dobę. Wszystko powyżej czeka i możesz to cofnąć.", limitOff: "Wyłączone",
    listLivesHere: "Ta lista jest zapisana tylko w tej przeglądarce. Na innym urządzeniu zaczniesz od pustej.", listNotSaved: "Przeglądarka nie pozwoliła zapisać zmiany. Nic się nie zmieniło.",
    savedPeople: "Twoi odbiorcy", orNewAddress: "Albo nowy adres", blockedCant: "Ten adres jest przez Ciebie zablokowany. Jeśli chcesz tu wysłać, odblokuj go w Odbiorcach.",
    lookalikeTitle: "To inny adres niż {name}", lookalikeBody: "Zgadza się tylko początek i koniec. Oszuści celowo tworzą takie adresy. Zaznaczone znaki są inne:", lookalikeAck: "Wiem, że to inny adres, i chcę tu wysłać",
    goesNow: "Pójdzie od razu", goesNowSub: "Ufasz temu adresowi, więc pieniądze nie czekają. Tego przelewu nie cofniesz.", waitInstead: "Przytrzymaj mimo to, z możliwością cofnięcia", sendNowInstead: "Wyślij od razu",
    whyLimit: "To więcej niż dzienny limit dla tego odbiorcy, więc przelew poczeka.", whyPrice: "Nie znam wartości tego tokena w dolarach, więc przelew poczeka.", whyFunds: "Część pieniędzy jest w Airlock, więc przelew poczeka.", whyWarning: "Ufasz temu adresowi, ale agent widzi sygnały ostrzegawcze, więc przelew poczeka.", whyOff: "Przelewy od razu są wyłączone, więc ten poczeka.",
    signNow: "Podpisz i wyślij od razu", sentNow: "Wysłano", sentNowNote: "Pieniądze są w portfelu odbiorcy.", done: "Gotowe", instantChip: "Od razu, zaufany", tourPeopleT: "Komu ufasz", tourPeopleB: "Każdy, komu wysyłasz. Zaufani dostają pieniądze od razu, zablokowani nic.",
    sourceText: "Tekst źródłowy po angielsku", checkPassed: "Warunek spełniony", checkFailed: "Warunek niespełniony", powered: "Dane dostarcza",
    cancelledSignature: "Anulowano podpis.",
    walletMissing: "Najpierw połącz portfel.",
    networkMismatch: "Sprawdź sieć w portfelu. Przełącz na {network} i spróbuj ponownie.",
    expired: "Transakcja nie dotarła do sieci {network}. Sprawdź sieć i podpisz ponownie w ciągu minuty.",
    failed: "Nie udało się dokończyć operacji. Przed kolejną próbą sprawdź jej status.",
    rpcUnavailable: "Nie udało się połączyć z usługą. Sprawdź połączenie.",
    tooMany: "Zbyt wiele zapytań. Spróbuj ponownie później.",
    insufficientSol: "Za mało SOL na opłatę sieciową.",
    checkTitle: "Sprawdzenie odbiorcy", checking: "Sprawdzam odbiorcę…", checkUnavailable: "Sprawdzenie jest teraz niedostępne. Sprawdzę odbiorcę, gdy pieniądze będą czekać.",
    checkOrdinary: "Zwyczajna historia. Przelew może dojść wcześniej.", checkUnknown: "Nic tu nie skraca czekania. Jeśli nie rozpoznajesz tego adresu, zadzwoń do odbiorcy.", checkIncomplete: "Nie udało się zebrać wszystkich danych. Przelew poczeka pełny czas.", checkWarning: "Silne sygnały ostrzegawcze. Nie wysyłaj, zanim nie porozmawiasz z tą osobą.", checkCaution: "To nie wygląda na portfel zwykłej osoby. Zanim wyślesz, potwierdź adres z właścicielem w rozmowie.",
    returnedWallet: "Z powrotem w Twoim portfelu", turnBackConfirmWallet: "Cofnąć ten przelew? Pieniądze wrócą prosto do Twojego portfela.",
    noSign: "Ten portfel nie obsługuje podpisywania wiadomości.",
    detailsSign: "Podpisz jeszcze raz w portfelu, żeby zapisać dane odbiorcy. To nic nie kosztuje.",
    detailsFailed: "Nie zapisano danych odbiorcy. Przelew jest w drodze bez nich.",
    detailsRetry: "Zapisz",
    contactInvalid: "To nie jest adres Solana.",
    contactSame: "To ten sam adres co odbiorca. Wpisz wcześniejszy adres tej osoby albo zostaw puste.",
    modelSaved: "Zapisano. Przy następnym sprawdzeniu agent użyje tych ustawień.",
    badKey: "Sprawdź klucz OpenRouter.",
    badModel: "Sprawdź identyfikator modelu OpenRouter.",
    BadSettings: "Sprawdź limity ochrony.",
    ZeroAmount: "Podaj kwotę większą od zera.",
    BadKind: "Wybierz typ odbiorcy.",
    InsufficientFunds: "Za mało środków.",
    UnsupportedToken: "Airlock obsługuje SOL i zwykłe tokeny SPL. Ten używa Token-2022, którego nie da się bezpiecznie chronić.",
    AmountTooSmall: "Przelew SOL musi mieć co najmniej 0,001 SOL.",
    BadRecipientAccount: "Konto tokenów odbiorcy się nie zgadza.",
    BadRecipient: "Sprawdź adres odbiorcy.",
    WindowClosed: "Czas ochrony dobiegł końca.",
    SelfWithdrawal: "Ta operacja jest niedostępna przy wypłacie na własny adres.",
    BadTs: "Nieprawidłowy czas doręczenia.",
    NoEvidence: "Brakuje danych uzasadniających decyzję.",
    Unauthorized: "Ten portfel nie ma uprawnień do tej operacji.",
    NotAPerson: "Ta operacja jest dostępna tylko przy przelewach do osób prywatnych.",
    TooEarly: "Na tę operację jest jeszcze za wcześnie.",
    Overflow: "Wartość wykracza poza obsługiwany zakres.",
    deleteDigit: "Usuń cyfrę", transaction: "Transakcja", requests: "Zapytania", requesting: "Pobieram testowe USDC…",
    departed: "Wysłano", landsIn: "Dotrze za", landed: "Dotarł", connect: "Połącz portfel", disconnect: "Rozłącz",
    balanceIn: "chronione", flights: "Przelewy", noFlights: "Jeszcze żadnych przelewów.", history: "Historia",
    amount: "Kwota", next: "Dalej", recipient: "Odbiorca", address: "Adres Solana", label: "Nazwa (opcjonalnie)",
    labelPh: "np. Mama, Brat, Wynajmujący", whoIsIt: "Komu płacisz?", review: "Podsumowanie",
    from: "Od", to: "Do", windowRange: "Czas ochrony", tower: "Agent", earlyIfHonest: "krócej, jeśli dane pokażą zwyczajną historię",
    signTakeoff: "Podpisz i wyślij", signing: "Czekam na podpis…", tookOff: "W drodze", sentNote: "Agent właśnie sprawdza odbiorcę. Dopóki przelew nie dotrze, cofniesz go jednym stuknięciem.", viewFlight: "Śledź przelew",
    noVault: "Ochrona nie jest jeszcze włączona", noVaultSub: "Wybierz raz najkrótszy i najdłuższy czas, przez jaki przelew do obcej osoby czeka, zanim dotrze.",
    createVault: "Włącz ochronę", refuelAmount: "Ile przenieść do chronionego salda?", refuelGo: "Wpłać",
    insufficient: "Za mało w portfelu", insufficientParked: "To więcej, niż wróciło do Airlock", walletBal: "Portfel", walletBalance: "Saldo portfela", onTheWay: "W drodze", parked: "Wróciło do Airlock:", moveToWallet: "Przenieś do portfela", sendProtected: "Wyślij z ochroną", faucetDone: "Testowe USDC są w drodze do portfela.", availableToSend: "Dostępne", fromWalletNote: "Pieniądze pobiorę z portfela w tym samym podpisie.", liveTower: "Agent działa", workerOff: "Agent offline — przelew i tak czeka pełny czas ochrony i można go cofnąć.", onChain: "Na Solanie", onChainSub: "Każdy krok to publiczna transakcja", agentSteps: "Wszystkie kroki agenta",
    evidence: "Dowody", onchain: "Hash na łańcuchu", openSolscan: "Otwórz w Solscan", copyLink: "Kopiuj link do statusu", copied: "Skopiowano",
    recipientView: "Ta strona jest dla odbiorcy — portfel niepotrzebny.", willLand: "Dotrze o", nothingToDo: "Nic nie musisz robić: dotrze automatycznie.", asset: "Co wysyłasz", valueMayChange: "Wartość w dolarach może się zmienić, zanim przelew dotrze. Liczba tokenów zostaje ta sama.", solReserve: "Trochę SOL zostaje w portfelu na opłaty sieci.", minSol: "Minimum 0,001 SOL", yourTokens: "Twoje tokeny", approxUsd: "około",
    landedAt: "Dotarł o", returnedAt: "Wrócił do nadawcy", flightNo: "Przelew", status: "Status", amountCol: "Kwota",
    settings: "Limity", agentKey: "Klucz agenta", guardKey: "Klucz anulowania z Telegrama", revoke: "Odwołaj teraz", revoked: "Odwołany",
    linkTelegram: "Połącz Telegram", linkTelegramSub: "Powiadomienia na telefonie i cofanie przelewu jednym stuknięciem.",
    seconds: "s", minutes: "min", hours: "h", days: "d", demoNote: "Sieć testowa. SOL i tokeny nie są tu prawdziwe.", turnBackConfirm: "Cofnąć ten przelew? Pieniądze wrócą do Airlock, skąd przeniesiesz je do portfela.", turnBackYes: "Tak, cofnij", turnBackKeep: "Zostaw",
    radarEmpty: "Jeszcze nie sprawdzono żadnych odbiorców.", recipients: "odbiorców", early: "Dotrze wcześniej", halfW: "Krótsze oczekiwanie", full: "Pełny czas", wouldReturn: "Wróciłby do nadawcy",
    fullWindowNote: "Wypłata do siebie zawsze czeka najdłużej.", landingNote: "dotrze", person: "Osoba", business: "Firma",
    back: "Wstecz", maxBtn: "Maks", tabHome: "Saldo", enter: "Otwórz", hello: "Cześć", gateTitle: "Połącz portfel", gateCancel: "wciąż możesz cofnąć", gateFine: "Jeden portfel to jedno konto, z własnymi limitami.",
    contactLabel: "Znany adres tej osoby (opcjonalnie)", contactPh: "Jej wcześniejszy adres, jeśli go masz", notFound: "Nie znaleziono przelewu.", testUsdc: "Pobierz testowe USDC", burner: "Portfel testowy (lokalny)", fixedNote: "Limity są zapisane na łańcuchu. Żeby je zmienić, włącz ochronę od nowa z nowym portfelem.", guardNote: "Może tylko cofnąć przelew do Airlock. Skradziony bot najwyżej odda Ci pieniądze.", agentCol: "Agent", detected: "Wykryty", local: "Lokalny", install: "Zainstaluj", openBot: "Otwórz bota", cancelHint: "Chcesz cofnąć ten przelew. Stuknij „Cofnij” i podpisz. Pieniądze wrócą do Airlock, skąd przeniesiesz je do portfela.",
  },
} as const;

type Keys<C extends Record<Lang, object>> = keyof C["en"] | keyof C["pl"];
export type Key = Keys<typeof UI> | Keys<typeof VOCAB>;

// Each language must supply every key, including keys first added in Polish.
const ui: Record<Lang, Record<Keys<typeof UI>, string>> = UI;
const vocabulary: Record<Lang, Record<Keys<typeof VOCAB>, string>> = VOCAB;
const messages: Record<Lang, Record<Key, string>> = {
  en: { ...vocabulary.en, ...ui.en },
  pl: { ...vocabulary.pl, ...ui.pl },
};

const Ctx = createContext<{ lang: Lang; setLang: (l: Lang) => void; t: (k: Key) => string }>({
  lang: "en",
  setLang: () => {},
  t: (k) => messages.en[k],
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>("en");
  useEffect(() => {
    const saved = localStorage.getItem("airlock.lang") === "pl" ? "pl" : "en";
    setLangState(saved);
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.querySelector('meta[name="description"]')?.setAttribute("content", messages[lang].description);
  }, [lang]);
  const setLang = (l: Lang) => {
    localStorage.setItem("airlock.lang", l);
    setLangState(l);
  };
  const network = CLUSTER === "mainnet-beta" ? "Solana Mainnet" : CLUSTER === "devnet" ? "Solana Devnet" : "Localnet";
  const t = (k: Key) => messages[lang][k].replace("{network}", network);
  return <Ctx.Provider value={{ lang, setLang, t }}>{children}</Ctx.Provider>;
}

export function useT() {
  const context = useContext(Ctx);
  return { ...context, ...formats[context.lang] };
}

/** Sound, (in the app) help, and language share one pill. */
export function LangToggle({ onHelp }: { onHelp?: () => void } = {}) {
  const { lang, setLang } = useT();
  const pl = lang === "pl";
  const audible = useSyncExternalStore(subscribeSound, soundEnabled, () => true);
  const title = pl ? (audible ? "Wycisz dźwięki" : "Włącz dźwięki") : (audible ? "Mute sounds" : "Enable sounds");
  return (
    <div className={`preferences ${s.flags}`}>
      <button type="button" className="sound-toggle" onClick={toggleSound}
        title={title} aria-label={pl ? "Dźwięki" : "Sounds"} aria-pressed={audible}>
        <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 9h4l5-4v14l-5-4H3z"/>
          {audible ? <path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9.3 9.3 0 0 1 0 13"/> : <path d="m16 10 5 5m0-5-5 5"/>}
        </svg>
      </button>
      {onHelp && (
        <button type="button" className="help-toggle" onClick={onHelp} title={pl ? "Jak to działa" : "How it works"} aria-label={pl ? "Jak to działa" : "How it works"}>
          {/* symmetric about x=12: the hook spans 9–15, the dot sits on the same axis */}
          <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 9.2a3 3 0 0 1 6 .3c0 2-3 2.6-3 4.5"/><path d="M12 17.6h.01" strokeWidth="2.6"/>
          </svg>
        </button>
      )}
      <span className={s.divider} aria-hidden/>
      <div className={s.langs} role="group" aria-label={pl ? "Język" : "Language"}>
          <button title="Polski" aria-label="Polski" aria-pressed={pl} onClick={() => { if (!pl) sound("select"); setLang("pl"); }}>
            <svg aria-hidden viewBox="0 0 26 17"><path fill="white" d="M0 0h26v17H0z"/><path fill="#dc143c" d="M0 8.5h26V17H0z"/></svg>
          </button>
          <button title="English" aria-label="English" aria-pressed={!pl} onClick={() => { if (pl) sound("select"); setLang("en"); }}>
            <svg aria-hidden viewBox="0 0 60 30" preserveAspectRatio="xMidYMid slice">
              <path fill="#012169" d="M0 0h60v30H0z"/>
              <path stroke="white" strokeWidth="6" d="M0 0l60 30M0 30 60 0"/>
              <path fill="#c8102e" d="M0 0v2.24L25.5 15H30zm60 30v-2.24L34.5 15H30zM0 30h4.47L30 17.24V15zM60 0h-4.47L30 12.76V15z"/>
              <path stroke="white" strokeWidth="10" d="M30 0v30M0 15h60"/>
              <path stroke="#c8102e" strokeWidth="6" d="M30 0v30M0 15h60"/>
            </svg>
          </button>
        </div>
    </div>
  );
}
