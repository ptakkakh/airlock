<p align="center">
  <img src="docs/images/icon.png" width="80" height="80" alt="Airlock">
</p>

<h1 align="center">Airlock</h1>

<p align="center">
  <a href="README.md">English</a> ·
  <b>Polski</b>
</p>

<p align="center">
  <b>Wysyłasz SOL, USDC lub inny token. Airlock sprawdza odbiorcę.</b><br>
  Program na Solanie zatrzymuje przelew na wybrany przez Ciebie czas. Agent sprawdza historię portfela w CoinGecko. Do chwili doręczenia możesz cofnąć przelew.
</p>

<p align="center">
  <a href="https://airlock-app.vercel.app/"><b>Demo bez portfela</b></a> ·
  <a href="#jak-używamy-coingecko-api"><b>Dane CoinGecko</b></a> ·
  <a href="#jak-używamy-solany"><b>Program na Solanie</b></a> ·
  <a href="#jak-decyduje-agent"><b>Reguły decyzji</b></a> ·
  <a href="#uruchomienie"><b>Uruchomienie</b></a> ·
  <a href="#co-zrobił-na-devnecie"><b>Wyniki</b></a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/solana-devnet-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Solana devnet">
  <a href="https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral"><img src="https://img.shields.io/badge/dane-CoinGecko%20API-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Dane: CoinGecko API"></a>
  <img src="https://img.shields.io/badge/anchor-1.2-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Anchor 1.2">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licencja-MIT-3a6df0?style=for-the-badge&labelColor=0b1d4a" alt="Licencja MIT"></a>
</p>

<p align="center">
  <img src="docs/images/demo.webp" alt="Prawdziwy przelew na devnecie w aplikacji: limity, wysyłka 25 USDC, agent sprawdza odbiorcę, doręczenie po minucie, cofnięcie i dowód na Solanie." width="100%">
</p>

W teście na devnecie agent skrócił oczekiwanie z **20 minut do 1 minuty** dla portfela z 99 dniami historii. Przy nowym adresie zachował pełne 20 minut. Brak historii nie wystarczył do przyspieszenia przelewu.

## Jak to wygląda

<table>
  <tr>
    <td width="50%"><img src="docs/images/landing.webp" alt="Strona startowa i saldo portfela na telefonie"></td>
    <td width="50%"><img src="docs/images/limits.webp" alt="Wybór, ile czeka przelew do nowej osoby, i podsumowanie przed podpisem"></td>
  </tr>
  <tr>
    <td><b>Start.</b> Jeden portfel, jedno saldo, nic do nauki.</td>
    <td><b>Twoje limity, zapisane na Solanie.</b> Najkrótszy i najdłuższy czas oczekiwania, raz, tylko dla tego portfela.</td>
  </tr>
  <tr>
    <td><img src="docs/images/transfer.webp" alt="Dwa przelewy: jeden doręczony po minucie, drugi cofnięty przez nadawcę"></td>
    <td><img src="docs/images/transfer-open.webp" alt="Skąd ten czas: sześć zaliczonych sprawdzeń z liczbami z CoinGecko i dwie transakcje na Solanie z linkami do Solscan"></td>
  </tr>
  <tr>
    <td><b>Każdy przelew sam się tłumaczy.</b> Doręczony po minucie albo cofnięty przez Ciebie: status, oś czasu i krótkie odpowiedzi do rozwinięcia.</td>
    <td><b>Skąd ten czas.</b> Sprawdzenia stojące za decyzją, z liczbami z CoinGecko, i każdy krok jako publiczna transakcja.</td>
  </tr>
</table>

Odbiorca dostaje publiczną stronę statusu (bez portfela), która mówi, kiedy dotrą pieniądze. Aplikacja działa na komputerze, na telefonie i jako Mini App w Telegramie, po polsku i po angielsku.

## Co zrobił na devnecie

Prawdziwe przebiegi, testowe pieniądze, prawdziwe dane. Program działa na devnecie, a odbiorcy to prawdziwe adresy z mainnetu, więc agent czyta ich prawdziwą historię w CoinGecko.

| Odbiorca | Zapytania do CoinGecko | Co się stało |
|---|---|---|
| Portfel z 99 dniami historii, 2 powracający wpłacający | 20 (+16 RPC) | Wszystkie sześć sprawdzeń „zwyczajności” zaliczone. Czas skrócony z 20 minut do minimalnej 1 minuty, hash dowodów zapisany w Memo, crank doręczył przelew. |
| Publiczny portfel giełdy, długa historia | 7 (+13 RPC) | Dotarł wcześniej, doręczony przez cranka. |
| Zupełnie nowy, pusty adres | 6 (+3 RPC) | Pełny czas ochrony: brak historii to nie dobra historia. |
| Ruchliwy adres, wiele małych wpłat przelewanych dalej na dwa portfele | 20 (cały budżet) | Wstrzymany na pełny czas. Model sam poszedł za pieniędzmi dwa kroki dalej i nazwał wzorzec „konto przepływowe”. |
| Ten sam portfel, nadawca kliknął **Cofnij** | — | 12 USDC z powrotem w Airlock jednym podpisem, „Cofnięty przez nadawcę” w logu. |
| Testowy przelew 5 USDC z połączonym Telegramem | — | Dotarł wcześniej; czat dostał decyzję agenta, a minutę później „doręczony”. |

Każda decyzja ma plik dowodów. Jego SHA-256 jest na Solanie, w koncie przelewu i w Memo, więc każdy może pobrać plik, policzyć hash i porównać.

## Jak to działa

Cały przepływ, od podłączenia portfela do dotarcia pieniędzy albo ich powrotu:

```mermaid
flowchart TD
  A([Podłączasz portfel]) --> B["Raz ustawiasz limity<br/>najkrótsze i najdłuższe czekanie<br/><code>init_vault</code>"]
  B --> C["Wysyłasz: SOL albo token, odbiorca,<br/>osoba albo firma"]
  C --> D["Jeden podpis: dopłata + <code>create_pending</code><br/>pieniądze czekają w PDA na Solanie"]
  D --> R(["Odbiorca dostaje publiczną stronę:<br/>kiedy dotrą"])
  D --> E{{"Agent sprawdza odbiorcę<br/>do 20 zapytań do CoinGecko"}}
  E -->|"zwyczajna historia (bramka S)"| F["Czekanie skrócone do minimum<br/><code>shorten</code>"]
  E -->|"wygląda na sklep albo freelancera"| HF["Czekanie skrócone o połowę<br/><code>shorten</code>"]
  E -->|"brak lub stare dane (bramka D)<br/>albo cokolwiek innego"| H["Pełne czekanie"]
  E -->|"wzorzec słupa, przelew do osoby (bramka R1)"| P["Wstrzymane, ponowne sprawdzenie<br/>po 10+ min"]
  P -->|"nadal słup"| G["Wraca do Ciebie<br/><code>refund</code>"]
  P -->|"już nie"| H
  H -. "sprawdzane ponownie w trakcie" .-> E
  F & HF & H --> I["Koniec czasu: crank wywołuje <code>release</code>"]
  I --> J([Na portfelu odbiorcy])
  D -. "klikasz Cofnij, w każdej chwili przed wypłatą" .-> K([Z powrotem na Twoim koncie Airlock])
  G --> K
```

**Kto co robi.** Przypadki użycia każdego aktora: Ty, odbiorca, agent AI, crank, który wypłaca o czasie, CoinGecko i Telegram.

<p align="center"><img src="docs/images/use-cases.pl.svg" alt="Diagram przypadków użycia UML: nadawca podłącza portfel, ustawia limity, wysyła, śledzi, cofa, wybiera model AI i łączy Telegram; agent AI sprawdza odbiorcę (w tym czyta historię portfela z CoinGecko), może skrócić czekanie albo zwrócić pieniądze i zapisuje hash dowodu; crank wypłaca po czasie; odbiorca widzi stronę statusu." width="100%"></p>

| | Zwykły przelew | Z Airlock |
|---|---|---|
| **Klikasz „wyślij”** | Pieniądze znikają | Czekają w programie na Solanie (PDA) |
| **Odbiorca wygląda zwyczajnie** | — | Agent skraca czas, nigdy poniżej Twojego minimum |
| **Odbiorca wygląda na „słupa”** | Przepadło | Agent oddaje pieniądze (tylko przy przelewach do osoby) |
| **Brak danych albo nieaktualne** | — | Nic nie jest skracane ani zwracane: pełny czas |
| **Zmieniasz zdanie** | Za późno | Cofasz jednym stuknięciem, dopóki nie dotrze |

Wystarcza jeden podpis: aplikacja dopłaca do konta Airlock z portfela dokładnie tyle, ile brakuje, i tworzy chroniony przelew w tej samej transakcji.

**Co można wysłać.** SOL i każdy zwykły token SPL (USDC, USDT, JUP, BONK, token spoza listy…). SOL czeka jako wrapped SOL i dociera do portfela odbiorcy jako zwykły SOL. Mintów Token-2022 program nie przyjmuje: permanent delegate, transfer hook, opłata za transfer albo wymagane memo mogłyby wyjąć pieniądze z escrowu albo zablokować ich zwrot. W czasie oczekiwania liczba tokenów się nie zmienia; przy wszystkim, co nie jest dolarową monetą, może się zmienić wartość w dolarach, i aplikacja mówi o tym przed podpisem.

## Jak używamy CoinGecko API

Dane CoinGecko to główny sygnał: decydują o każdym czasie oczekiwania i każdym zwrocie. Solana RPC tylko mapuje konta tokenów na właścicieli, sprawdza, czy CoinGecko nie jest w tyle za siecią, i ogranicza wiek adresu. **RPC może zablokować decyzję, nigdy jej nie wywołuje.**

Dla każdego przelewu agent bada odbiorcę z budżetem najwyżej 20 zapytań do CoinGecko (6 przy cogodzinnym ponownym sprawdzeniu):

| Endpoint | Czego dowiaduje się agent |
|---|---|
| `GET /onchain/networks/solana/wallets/{address}/transfers` | Ilu *różnych* właścicieli wpłaciło odbiorcy w 24 h i ilu po raz pierwszy; jak szybko i dokąd każda wpłata poszła dalej; 30-dniowe okna wstecz dla wieku i rytmu; ciągłość ze znanym kontaktem. |
| `GET /onchain/wallets/{address}/balances?networks=solana` | Czy odbiorca trzyma saldo? Czy adres, na który przelewa, ma rozmiar giełdy (wtedy nigdy automatycznego zwrotu)? |
| `GET /onchain/networks/solana/wallets/{address}/trades` | Natychmiastowe wymiany USDC→SOL po wpłatach. |
| `GET /onchain/simple/networks/solana/token_price/{addresses}` | Wartość w USD wypłat w innych tokenach. |
| `GET /key` | Rozliczenie kredytów na każde dochodzenie. |

Każde zapytanie trafia do logu z adresem URL (bez klucza), parametrami, czasem, statusem HTTP i SHA-256 odpowiedzi. Log, policzone metryki i decyzja tworzą **plik dowodów**, którego hash trafia na Solanę. Każdy krok widać na żywo w aplikacji, pod **Powered by CoinGecko API**.

Kod: [`apps/worker/src/sources.ts`](apps/worker/src/sources.ts), [`apps/worker/src/investigator.ts`](apps/worker/src/investigator.ts).

## Jak używamy Solany

Program w Anchorze, [`chain/programs/airlock/src/lib.rs`](chain/programs/airlock/src/lib.rs), na devnecie [`toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3`](https://solscan.io/account/toeC7VkiFHkGQFFTc1GfXSWXmpCbGXQzjGMPcQsNGe3?cluster=devnet), trzyma każdy chroniony przelew w PDA:

| Instrukcja | Kto | Co może |
|---|---|---|
| `init_vault(floor, max, agent, guard)` | właściciel | Jedno konto Airlock na portfel, z najkrótszym i najdłuższym czasem. |
| `create_pending(amount, kind)` | właściciel | Przenosi przelew na konto oczekujące. `kind` to osoba albo firma. |
| `shorten(new_ts, evidence_hash)` | agent | Nigdy wcześniej niż minimum właściciela. |
| `extend(new_ts, evidence_hash)` | agent | Nigdy później niż maksimum właściciela. |
| `refund(evidence_hash)` | właściciel albo agent | Właściciel zawsze przed doręczeniem. Agent tylko przy przelewach do osoby i tylko na konto właściciela. |
| `release()` | każdy | Po `release_ts`, tylko na konto tokenów odbiorcy. Crank workera wywołuje to co 60 s. |
| `revoke_agent` / `revoke_guard` | właściciel | Wyłącza agenta albo klucz anulowania z Telegrama w dowolnej chwili. |

Program przyjmuje SOL (jako wrapped SOL) i zwykłe tokeny SPL; minty Token-2022 odrzuca błędem `UnsupportedToken`. Wypłaty do samego siebie zawsze czekają pełne maksimum (oszuści mówią „najpierw wypłać do siebie”). Każda decyzja agenta ma Memo `airlock:v1:<pending>:<akcja>:<hash dowodów>`.

## Jak decyduje agent

Model językowy prowadzi dochodzenie: które zapytania do CoinGecko, jak głęboko, czy iść za pieniędzmi o krok dalej. Kod zawsze wykonuje obowiązkowe minimum i pilnuje budżetu. **Samą decyzję liczą deterministyczne, publiczne reguły w [`packages/shared/src/gates.ts`](packages/shared/src/gates.ts). Żaden model ich nie obejdzie.**

- **Bramka D, komplet danych.** Wszystkie zapytania się udały, stronicowanie dokończone, CoinGecko nie jest w tyle, salda świeże. Inaczej: bez skracania, bez zwrotu, a wcześniejsze skrócenie wraca do maksimum.
- **Bramka S, wcześniejsze doręczenie.** Adres ma co najmniej 90 dni, zwyczajne zachowanie, brak fali nowych wpłacających w 7 dni, brak nagłej zmiany rytmu.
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
- Bez tokenów Token-2022 i bez NFT. W czasie oczekiwania wartość przelewu w dolarach zmienia się razem z ceną tokena (poza dolarowymi monetami).
- Progi to wartości startowe, nieskalibrowane na oznaczonych danych o oszustwach. Reguły są publiczne, więc ostrożny oszust może uniknąć automatycznego zwrotu. Wstrzymanie, wyjaśnienie i cofnięcie zostają.
- Na Solanie nigdy nie trafiają etykiety typu „oszustwo”, tylko decyzja i hash dowodów.
- Na razie tylko devnet; uprawnienie do aktualizacji programu trzyma zespół na czas hackathonu.

## Licencja

[MIT](LICENSE). Dane: [Powered by CoinGecko API](https://www.coingecko.com/en/api/?utm_source=airlock&utm_medium=referral). Airlock nie jest powiązany z CoinGecko.
