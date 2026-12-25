<p align="center">
  <img src="docs/images/icon.png" width="80" height="80" alt="Airlock">
</p>

<h1 align="center">Airlock</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <b>Polski</b>
</p>

<p align="center">
  <b>Ty wysyłasz. Airlock sprawdza odbiorcę.</b><br>
  Twoje SOL lub tokeny czekają w programie na Solanie, a agent sprawdza historię portfela odbiorcy.<br>
  Do chwili doręczenia możesz cofnąć przelew.
</p>

<p align="center">
  <a href="https://airlock-app.vercel.app/"><b>Otwórz wersję testową</b></a> ·
  <a href="#jak-to-działa"><b>Jak to działa</b></a> ·
  <a href="#jak-decyduje-agent"><b>Reguły decyzji</b></a> ·
  <a href="#stan-projektu"><b>Stan projektu</b></a> ·
  <a href="#uruchomienie"><b>Uruchomienie</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/status-wersja%20testowa-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Status: wersja testowa na devnecie">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-MIT-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Licencja MIT"></a>
</p>

<p align="center">
  <img src="docs/images/demo.webp" alt="Przelew testowy w aplikacji: limity, wysyłka 25 USDC, agent sprawdza odbiorcę, doręczenie po minucie, cofnięcie i dowód na Solanie." width="100%">
</p>

Zwykły przelew krypto jest ostateczny w chwili podpisu. Airlock dodaje przerwę, jaką dałby Ci bank: przelew do kogoś nowego czeka, a jak długo, zależy od tego, kto jest po drugiej stronie. Portfel z dobrą historią dostaje pieniądze szybciej. Pusty albo podejrzany czeka pełny czas, który wybierzesz.

- **Portfel zostaje Twój.** Nadal używasz Phantoma. Airlock chroni przelewy rozpoczęte w Airlock i nic poza nimi.
- **Wynik sprawdzenia widzisz przed podpisem,** a powody każdej decyzji także po nim.
- **Ty decydujesz, komu ufasz.** Każdy, komu wysyłasz, trafia na listę odbiorców. Gdy przelew dotrze, możesz zaufać adresowi i kolejne pójdą od razu, do dziennego limitu, który wybierzesz. Na zablokowany adres Airlock nic nie wyśle. Adres udający znajomy zatrzyma Cię przed podpisem.
- **Agent nie może zabrać pieniędzy.** Program pozwala mu zmienić czas doręczenia w Twoich limitach albo oddać pieniądze Tobie. Nie ma jak wysłać ich nigdzie indziej.

> [!WARNING]
> Airlock to wersja testowa na devnecie Solany, tylko z testowymi pieniędzmi. Program nie przeszedł audytu. Zobacz [Stan projektu](#stan-projektu).

## Jak to wygląda

<table>
  <tr>
    <td width="50%"><img src="docs/images/onboarding.webp" alt="Pierwszy ekran wprowadzenia (po angielsku)"></td>
    <td width="50%"><img src="docs/images/limits.webp" alt="Wybór, ile czeka przelew do nowej osoby, i podsumowanie przed podpisem"></td>
  </tr>
  <tr>
    <td><b>Krótkie wprowadzenie.</b> Podłączasz portfel i widzisz, po co jest czekanie.</td>
    <td><b>Twoje limity, zapisane na Solanie.</b> Najkrótszy i najdłuższy czas oczekiwania, raz, tylko dla tego portfela.</td>
  </tr>
  <tr>
    <td><img src="docs/images/transfer.webp" alt="Dwa przelewy: jeden doręczony po minucie, drugi cofnięty przez nadawcę"></td>
    <td><img src="docs/images/transfer-open.webp" alt="Skąd ten czas: sześć zaliczonych sprawdzeń z liczbami i dwie transakcje na Solanie z linkami do Solscan"></td>
  </tr>
  <tr>
    <td><b>Każdy przelew sam się tłumaczy.</b> Doręczony po minucie albo cofnięty przez Ciebie: status, oś czasu i krótkie odpowiedzi do rozwinięcia.</td>
    <td><b>Skąd ten czas.</b> Sprawdzenia stojące za decyzją, z liczbami, i każdy krok jako publiczna transakcja.</td>
  </tr>
</table>

Odbiorca dostaje publiczną stronę statusu (bez portfela), która mówi, kiedy dotrą pieniądze. Aplikacja działa na komputerze i na telefonie, po polsku i po angielsku; powiadomienia wysyła bot w Telegramie.

## Wyniki testów

Przebiegi z grudnia 2026 z testowymi pieniędzmi na devnecie. Odbiorcy to prawdziwe adresy z mainnetu, więc agent czytał ich prawdziwą historię, tutaj z CoinGecko.

| Odbiorca | Zapytania do CoinGecko | Co się stało |
|---|---|---|
| Portfel z 99 dniami historii, 2 powracający wpłacający | 20 (+16 RPC) | Wszystkie sześć sprawdzeń „zwyczajności” zaliczone. Czas skrócony z 20 minut do minimalnej 1 minuty, hash dowodów zapisany w Memo, crank doręczył przelew. |
| Publiczny portfel giełdy, długa historia | 7 (+13 RPC) | Dotarł wcześniej, doręczony przez cranka. |
| Zupełnie nowy, pusty adres | 6 (+3 RPC) | Pełny czas ochrony: brak historii to nie dobra historia. |
| Ruchliwy adres, wiele małych wpłat przelewanych dalej na dwa portfele | 20 (cały budżet) | Wstrzymany na pełny czas. Model sam poszedł za pieniędzmi dwa kroki dalej i nazwał wzorzec „konto przepływowe”. |
| Ten sam portfel, nadawca kliknął **Cofnij** | — | 12 USDC z powrotem jednym podpisem, „Cofnięty przez nadawcę” w logu. |
| Testowy przelew 5 USDC z połączonym Telegramem | — | Dotarł wcześniej; czat dostał decyzję agenta, a minutę później „doręczony”. |

Każda decyzja ma plik dowodów. Jego SHA-256 jest na Solanie, w koncie przelewu i w Memo, więc każdy może pobrać plik, policzyć hash i porównać.

## Jak to działa

Cały przepływ, od podłączenia portfela do dotarcia pieniędzy albo ich powrotu:

```mermaid
flowchart TD
  A([Podłączasz portfel]) --> B["Raz ustawiasz limity<br/>najkrótsze i najdłuższe czekanie<br/><code>init_vault</code>"]
  B --> C["Wysyłasz: SOL albo token, odbiorca,<br/>osoba albo firma"]
  C --> D["Wynik sprawdzenia, potem jeden podpis<br/><code>open_lane</code><br/>pieniądze czekają w PDA na Solanie"]
  D --> R(["Odbiorca dostaje publiczną stronę:<br/>kiedy dotrą"])
  D --> E{{"Agent sprawdza odbiorcę<br/>w stałym budżecie zapytań"}}
  E -->|"zwyczajna historia (bramka S)"| F["Czekanie skrócone do minimum<br/><code>shorten</code>"]
  E -->|"wygląda na sklep albo freelancera"| HF["Czekanie skrócone o połowę<br/><code>shorten</code>"]
  E -->|"brak lub stare dane (bramka D)<br/>albo cokolwiek innego"| H["Pełne czekanie"]
  E -->|"wzorzec słupa, przelew do osoby (bramka R1)"| P["Wstrzymane, ponowne sprawdzenie<br/>po 10+ min"]
  P -->|"nadal słup"| G["Wraca do Ciebie<br/><code>refund</code>"]
  P -->|"już nie"| H
  H -. "sprawdzane ponownie w trakcie" .-> E
  F & HF & H --> I["Koniec czasu: crank wywołuje <code>release</code>"]
  I --> J([Na portfelu odbiorcy])
  D -. "klikasz Cofnij, w każdej chwili przed wypłatą" .-> K([Z powrotem w Twoim portfelu])
  G --> K
```

**Kto co robi.** Przypadki użycia każdego aktora: Ty, odbiorca, agent AI, crank, który wypłaca o czasie, źródło danych portfela i Telegram.

<p align="center"><img src="docs/images/use-cases.pl.svg" alt="Diagram przypadków użycia UML: nadawca podłącza portfel, ustawia limity, wysyła, śledzi, cofa, wybiera model AI i łączy Telegram; agent AI sprawdza odbiorcę (w tym czyta historię portfela), może skrócić czekanie albo zwrócić pieniądze i zapisuje hash dowodu; crank wypłaca po czasie; odbiorca widzi stronę statusu." width="100%"></p>

| | Zwykły przelew | Z Airlock |
|---|---|---|
| **Klikasz „wyślij”** | Pieniądze znikają | Czekają w programie na Solanie (PDA) |
| **Odbiorca wygląda zwyczajnie** | — | Agent skraca czas, nigdy poniżej Twojego minimum |
| **Odbiorca wygląda na „słupa”** | Przepadło | Agent oddaje pieniądze (tylko przy przelewach do osoby) |
| **Brak danych albo nieaktualne** | — | Nic nie jest skracane ani zwracane: pełny czas |
| **Zmieniasz zdanie** | Za późno | Cofasz jednym stuknięciem, dopóki nie dotrze |

Wystarcza jeden podpis: pieniądze wychodzą z portfela i chroniony przelew powstaje w tej samej transakcji, więc albo jest chroniony, albo nic się nie ruszyło. Cofnięty lub zwrócony przelew wraca prosto do Twojego portfela.

**Co można wysłać.** SOL i każdy zwykły token SPL (USDC, USDT, JUP, BONK, token spoza listy…). SOL czeka jako wrapped SOL i dociera do portfela odbiorcy jako zwykły SOL. Mintów Token-2022 program nie przyjmuje: permanent delegate, transfer hook, opłata za transfer albo wymagane memo mogłyby wyjąć pieniądze z escrowu albo zablokować ich zwrot. W czasie oczekiwania liczba tokenów się nie zmienia; przy wszystkim, co nie jest dolarową monetą, może się zmienić wartość w dolarach, i aplikacja mówi o tym przed podpisem.

## Skąd są dane

O każdym czasie oczekiwania i każdym zwrocie decyduje historia portfela odbiorcy. Agent czyta ją z jednego z dwóch źródeł, wybieranego przez `DATA_SOURCE`:

| | Helius | CoinGecko |
|---|---|---|
| **Wymaga** | Adresu Helius w `DATA_RPC_URL` | `COINGECKO_API_KEY`, plan Analyst lub wyższy |
| **Czyta** | Transfery, salda i ceny z indeksowanych danych Solany | Transfery, salda, wymiany i ceny z on-chain API |
| **Spam bezwartościowych tokenów** | Transfery poniżej 0,50 USD są pomijane | Bez filtra: spam może sprawić, że portfel wygląda zwyczajniej, niż jest |

Gdy `DATA_SOURCE` jest puste, agent używa CoinGecko, jeśli ustawiono jego klucz, a w przeciwnym razie Heliusa. Wersja testowa online korzysta z Heliusa.

Niezależnie od źródła sprawdzenie ma stały budżet zapytań (20 zapytań wielkości CoinGecko na przelew, 6 przy cogodzinnym ponownym sprawdzeniu). Solana RPC mapuje konta tokenów na właścicieli, sprawdza, czy historia nie jest w tyle za siecią, i ogranicza wiek adresu. **RPC może zablokować decyzję, nigdy jej nie wywołuje.**

Każde zapytanie trafia do logu z adresem URL (bez klucza), parametrami, czasem, statusem HTTP i SHA-256 odpowiedzi. Log, policzone metryki i decyzja tworzą **plik dowodów**, którego hash trafia na Solanę.

Kod: [`investigator.ts`](apps/worker/src/investigator.ts) (narzędzia i obowiązkowe minimum), [`heliusSource.ts`](apps/worker/src/heliusSource.ts), [`sources.ts`](apps/worker/src/sources.ts) (klient CoinGecko, budżet, log zapytań).

## Jak używamy Solany

Program w Anchorze, [`chain/programs/airlock/src/lib.rs`](chain/programs/airlock/src/lib.rs), na devnecie [`CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx`](https://solscan.io/account/CDttbzCPTTYtUZ5yZMoPinfKuTzUTodxmsbFUN9WwRmx?cluster=devnet), trzyma każdy chroniony przelew w PDA:

| Instrukcja | Kto | Co może |
|---|---|---|
| `init_vault(floor, max, agent, guard)` | właściciel | Jedno konto Airlock na portfel, z najkrótszym i najdłuższym czasem. |
| `open_lane(kind)` | każdy | Zamienia pieniądze wysłane na adres pośredni odbiorcy (wyliczony z Twojego konta i odbiorcy) w oczekujący przelew. Aplikacja robi oba kroki w jednej transakcji. `kind` to osoba albo firma. |
| `create_pending(amount, kind)` | właściciel | To samo z pieniędzy leżących już na koncie Airlock. Służy też do wypłat do samego siebie. |
| `rescue_lane(kind)` | właściciel | Odzyskuje z adresu pośredniego tokeny, które nie mogą stać się przelewem, tylko na konto tokenów właściciela. |
| `shorten(new_ts, evidence_hash)` | agent | Nigdy wcześniej niż minimum właściciela. |
| `extend(new_ts, evidence_hash)` | agent | Nigdy później niż maksimum właściciela. |
| `refund(evidence_hash)` | właściciel, klucz anulowania albo agent | Zawsze przed doręczeniem i tylko z powrotem do właściciela. Agent tylko przy przelewach do osoby. |
| `release()` | każdy | Po `release_ts`, tylko na konto tokenów odbiorcy. Crank workera wywołuje to co 60 s. |
| `revoke_agent` / `revoke_guard` | właściciel | Wyłącza agenta albo klucz anulowania z Telegrama w dowolnej chwili. |

Program przyjmuje SOL (jako wrapped SOL) i zwykłe tokeny SPL; minty Token-2022 odrzuca błędem `UnsupportedToken`. Wypłaty do samego siebie zawsze czekają pełne maksimum (oszuści mówią „najpierw wypłać do siebie”). Każda decyzja agenta ma Memo `airlock:v1:<pending>:<akcja>:<hash dowodów>`.

## Jak decyduje agent

Model językowy prowadzi dochodzenie: którą historię przeczytać, jak głęboko, czy iść za pieniędzmi o krok dalej. Kod zawsze wykonuje obowiązkowe minimum i pilnuje budżetu; z Heliusem to minimum idzie pierwsze, więc nieudane dodatkowe zapytanie modelu nie zepsuje danych. **Samą decyzję liczą deterministyczne, publiczne reguły w [`packages/shared/src/gates.ts`](packages/shared/src/gates.ts). Żaden model ich nie obejdzie.**

- **Bramka D, komplet danych.** Wszystkie zapytania się udały, stronicowanie dokończone, historia nie jest w tyle za siecią, salda świeże. Inaczej: bez skracania, bez zwrotu, a wcześniejsze skrócenie wraca do maksimum.
- **Bramka S, wcześniejsze doręczenie.** Adres ma co najmniej 90 dni, zwyczajne zachowanie, brak fali nowych wpłacających w 7 dni, brak nagłej zmiany rytmu. Gdy da się przeczytać całą historię (Helius), musi też wyraźnie wskazywać na zwykłą osobę, która używała adresu w ostatnich 90 dniach.
- **Ostrzeżenia.** Oceniana jest cała historia adresu ([`signs.ts`](packages/shared/src/signs.ts)). Wyrządzona już krzywda liczy się wprost i nic jej nie skreśla: ludzie, którym zabrano kilka tokenów naraz, grosze rozsyłane obcym, podrobiony adres. Resztę ważą proste drzewa decyzyjne wyuczone na 1623 prawdziwych adresach ([`model.ts`](packages/shared/src/model.ts)): kto i jak często płaci, komu adres odsyła pieniądze, jak długo pieniądze zostają i jak używany jest portfel. W testach na zgłoszonych oszustach, których nigdy nie widziały, ostrzegły przed 9 na 10. Mylą się też przy zwykłych osobach, najczęściej przy tych, które nie wymieniają tokenów. Uwaga albo silne ostrzeżenie pojawia się przed podpisem i w powiadomieniu. Wyklucza wcześniejszą wypłatę i samo nigdy nie zwraca pieniędzy. Portfel bez historii nie dostaje ostrzeżenia, tylko pełny czas.
- **Bramka R1, automatyczny zwrot.** Wszystko naraz, w dwóch ocenach co najmniej 10 minut od siebie: zadeklarowana osoba (pilnowane też na Solanie); adres młodszy niż 14 dni; co najmniej 5 różnych wpłacających w 24 h, 80% po raz pierwszy; co najmniej 90% każdej wpłaty wypłacone dalej, mediana poniżej 30 minut; saldo poniżej 20 USD; wypłaty na najwyżej 2 adresy, żaden wielkości giełdy; adres docelowy też przesyła dalej albo zasilają go inne świeże adresy.
- **Brak danych nigdy niczego nie skraca i nigdy nie zwraca.** Oznacza pełny czas.

Model pisze najwyżej jedno zdanie wyjaśnienia. Każda liczba w nim, której nie ma w policzonych metrykach, jest odrzucana i zastępowana szablonem. Modele działają przez [OpenRouter](https://openrouter.ai); każdy portfel może wybrać własny model i podać własny klucz w **Limitach**, z podpisem portfela.

## Telegram

[@airlock_transfers_bot](https://t.me/airlock_transfers_bot) wysyła decyzję agenta i wynik każdego przelewu, z przyciskiem otwierającym przelew do cofnięcia. Połączysz czat w **Limity → Połącz Telegram**. Bot nigdy niczego nie podpisuje.

## Uruchomienie

Wymaga Node 22+ (testowane na 26) i pnpm 11. Lokalny łańcuch: Linux albo WSL z Solana CLI (Agave) i Anchorem 1.2. Devnet nie potrzebuje żadnego z nich.

```bash
git clone https://github.com/ptakkakh/airlock && cd airlock
pnpm install
pnpm verify:evidence              # sprawdź sumy SHA-256 zapisanych decyzji
cp .env.example .env              # na pierwsze uruchomienie każdy klucz jest opcjonalny
pnpm build
pnpm dev:worker                   # agent, listener, crank, API na :8790
pnpm dev:web                      # aplikacja na http://localhost:3000
pnpm dev:bot                      # opcjonalnie, wymaga TELEGRAM_BOT_TOKEN
```

W sieci testowej lista portfeli ma portfel testowy, a **Testowe USDC** woła faucet workera (trochę SOL i 100 testowych USDC). Testy, zmienne środowiskowe i lokalny walidator: [README.md](README.md#run-it-locally).

## Ograniczenia

- Świeży adres użyty raz i milczący do doręczenia jest dla danych niewidoczny. Chronią wtedy tylko czas (maksimum), ciągłość kontaktu i cofnięcie jednym stuknięciem.
- Oszustwa z wpłatą na adres depozytowy giełdy są rozpoznawane jako konto giełdy i nigdy nie są zwracane automatycznie.
- Przelew na zaufany adres to zwykły przelew z portfela: nie da się go cofnąć. Lista odbiorców jest zapisana tylko w Twojej przeglądarce.
- Bez tokenów Token-2022 i bez NFT. W czasie oczekiwania wartość przelewu w dolarach zmienia się razem z ceną tokena (poza dolarowymi monetami).
- Progi to wartości startowe, nieskalibrowane na oznaczonych danych o oszustwach. Reguły są publiczne, więc ostrożny oszust może uniknąć automatycznego zwrotu. Wstrzymanie, wyjaśnienie i cofnięcie zostają.
- Na Solanie nigdy nie trafiają etykiety typu „oszustwo”, tylko decyzja i hash dowodów.

## Stan projektu

Airlock jest w budowie. Aplikacja online to wersja testowa: devnet Solany, portfel testowy, faucet testowych USDC z limitem i prawdziwy agent.

**Wersja online jest starsza niż to repozytorium.** Używa poprzedniego programu, [`toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3`](https://solscan.io/account/toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3?cluster=devnet), w którym cofnięty przelew wraca na konto Airlock, a nie do portfela. Z tej wersji pochodzą też obrazy powyżej.

Zanim pojawią się prawdziwe pieniądze:

- [ ] Niezależny audyt programu na Solanie
- [ ] Aktualizacje programu pod kontrolą multisiga zamiast jednego klucza
- [ ] Progi decyzji skalibrowane na oznaczonych danych o oszustwach
- [ ] Przeniesienie aplikacji online na obecny program
- [ ] Wydanie na mainnecie

## Licencja

[MIT](LICENSE). Dane w wynikach testów i nagranych przykładach: [Powered by CoinGecko API](https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral). Airlock nie jest powiązany z CoinGecko.
