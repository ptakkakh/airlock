// Pure parts of the bot: message formatting per decision/lang, button selection, secret check, /notify handling.
// run: pnpm --filter @airlock/bot test   (compiles to dist/ first)
import { test } from "node:test";
import assert from "node:assert/strict";

const F = await import("../dist/format.js");
const S = await import("../dist/server.js");

const P = "7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU";
const R = "9fQaZ5h3m1Yy9T1nq3x8rS7c2VwK4eLpDdA6bGHJkLmN";
const NOW = 1_800_000_000;
const HTTP = "http://localhost:3000", HTTPS = "https://airlock.example";
const base = { type: "decision", pending: P, owner: R, recipient: R, amount: 400, headline: "Arrives early · A person with an ordinary history · R2", hypothesis: "H1_person_with_history", tx: "sig", releaseTs: NOW + 3600 };

test("decision message: status line from DECISION_COPY in the chat language, amount, short recipient", () => {
  const pl = F.formatDecision({ ...base, decision: "shorten_floor" }, "pl", HTTP, NOW);
  const lines = pl.text.split("\n");
  assert.equal(lines[0], "✓ <b>Dotrze wcześniej</b>");
  assert.equal(lines[1], "400 USDC → 9fQa…kLmN");
  assert.equal(lines[2], "Osoba ze zwyczajną historią", "Polish chats get the Polish hypothesis, not the English headline");
  assert.equal(lines[3], "do cofnięcia jeszcze: 1 h");

  const en = F.formatDecision({ ...base, decision: "shorten_floor", amount: 1234.5 }, "en", HTTP, NOW);
  assert.match(en.text, /^✓ <b>Arrives early<\/b>\n1,234\.5 USDC → 9fQa…kLmN\nArrives early · A person/);
  assert.match(en.text, /reversible for: 1 h$/);
});

test("every decision has copy and at most one leading symbol; no airline words", () => {
  for (const d of ["shorten_floor", "half", "max", "extend_max", "refund_pending", "refund"]) {
    for (const lang of ["pl", "en"]) {
      const m = F.formatDecision({ ...base, decision: d }, lang, HTTP, NOW);
      assert.match(m.text.split("\n")[0], /^[✓•!↩] <b>[^<]+<\/b>$/, `${d}/${lang}`);
      assert.doesNotMatch(m.text, /hangar|tower|wież|pilot|airline|boarding|landing/i);
    }
  }
});

test("missing data is said plainly instead of describing the recipient", () => {
  const n = { ...base, decision: "max", hypothesis: "unknown", headline: "Full protection time · Not enough signal yet", dataComplete: false };
  assert.equal(F.formatDecision(n, "pl", HTTP, NOW).text.split("\n")[2], "Nie udało się pobrać wszystkich danych o odbiorcy");
  assert.equal(F.formatDecision(n, "en", HTTP, NOW).text.split("\n")[2], "Some of the recipient's data could not be loaded");
  assert.equal(F.formatDecision({ ...n, hypothesis: "H4_fresh_quiet", dataComplete: true }, "pl", HTTP, NOW).text.split("\n")[2], "Nowy adres bez historii");
});

test("refund already done on-chain: no time left line; label shown", () => {
  const m = F.formatDecision({ ...base, decision: "refund", label: "Brat <x>" }, "pl", HTTP, NOW);
  assert.match(m.text, /^↩ <b>Wrócił do Ciebie<\/b>\n400 USDC → Brat &lt;x&gt; \(9fQa…kLmN\)/);
  assert.doesNotMatch(m.text, /cofnięcia/);
});

test("buttons: view always; cancel only for warn, and for bad while the refund is not on-chain", () => {
  const texts = (d, tx = "sig", lang = "pl") => F.decisionButtons({ pending: P, decision: d, tx }, lang, HTTPS).inline_keyboard[0].map((b) => b.text);
  assert.deepEqual(texts("shorten_floor"), ["Zobacz przelew"]);
  assert.deepEqual(texts("half"), ["Zobacz przelew"]);
  assert.deepEqual(texts("max"), ["Zobacz przelew"]);
  assert.deepEqual(texts("extend_max"), ["Zobacz przelew", "Cofnij przelew"]);
  assert.deepEqual(texts("refund_pending", null, "en"), ["View transfer", "Cancel transfer"]);
  assert.deepEqual(texts("refund", "sig"), ["Zobacz przelew"]);
  assert.deepEqual(texts("refund", null), ["Zobacz przelew", "Cofnij przelew"]);
  for (const d of ["shorten_floor", "extend_max", "refund"]) {
    const all = F.decisionButtons({ pending: P, decision: d, tx: null }, "en", HTTPS).inline_keyboard.flat();
    assert.ok(all.every((b) => !/release|now|teraz|wypuść/i.test(b.text)), "never offers release now");
  }
});

test("buttons: always plain links (never a Mini App), none for private hosts; cancel goes to ?cancel=1", () => {
  const [view, cancel] = F.decisionButtons({ pending: P, decision: "extend_max", tx: null }, "pl", HTTPS).inline_keyboard[0];
  assert.deepEqual(view, { text: "Zobacz przelew", url: `${HTTPS}/app/transfer/${P}` });
  assert.deepEqual(cancel, { text: "Cofnij przelew", url: `${HTTPS}/app/transfer/${P}?cancel=1` });
  const PUBLIC_HTTP = "http://airlock.example";
  const [v2] = F.decisionButtons({ pending: P, decision: "max", tx: "s" }, "pl", PUBLIC_HTTP + "/").inline_keyboard[0];
  assert.deepEqual(v2, { text: "Zobacz przelew", url: `${PUBLIC_HTTP}/app/transfer/${P}` });
  // Telegram answers 400 "Wrong HTTP URL" for localhost/LAN buttons, so the message goes out without them
  assert.deepEqual(F.decisionButtons({ pending: P, decision: "max", tx: "s" }, "pl", HTTP).inline_keyboard, []);
  assert.deepEqual(F.openAppKeyboard("en", "http://192.168.1.20:3000").inline_keyboard, []);
  assert.deepEqual(F.openAppKeyboard("pl", HTTPS).inline_keyboard[0][0], { text: "Otwórz Airlock", url: `${HTTPS}/app` });
  assert.deepEqual(F.openAppKeyboard("en", PUBLIC_HTTP).inline_keyboard[0][0], { text: "Open Airlock", url: `${PUBLIC_HTTP}/app` });
});

test("landed / returned / cancelled messages", () => {
  const n = { pending: P, owner: R, recipient: R, amount: 25 };
  assert.equal(F.formatStatus({ ...n, type: "landed" }, "pl", HTTP).text, "✓ <b>Dotarł</b>\n25 USDC → 9fQa…kLmN\nOdbiorca ma pieniądze");
  assert.equal(F.formatStatus({ ...n, type: "returned" }, "en", HTTP).text, "↩ <b>Came back to you</b>\n25 USDC → 9fQa…kLmN\nBack in Airlock");
  assert.match(F.formatStatus({ ...n, type: "cancelled" }, "pl", HTTP).text, /^↩ <b>Cofnięty przez nadawcę<\/b>/);
  assert.equal(F.formatNotify({ ...n, type: "weird" }, "pl", HTTP), null);
});

test("/status list and time left", () => {
  assert.equal(F.formatFlights([], "pl", NOW), "Nic nie jest teraz w drodze.");
  const list = [
    { pending: P, recipient: R, amount: 10, releaseTs: NOW + 2 * 3600 + 600, createdTs: 1, status: "in_air" },
    { pending: P, recipient: R, amount: 99, releaseTs: NOW - 5, createdTs: 3, status: "landed" },
    { pending: P, recipient: R, amount: 5, releaseTs: NOW + 90, createdTs: 2, status: "in_air", label: "Ania" },
  ];
  assert.equal(F.formatFlights(list, "pl", NOW), "<b>W drodze</b> (2)\n• 5 USDC → Ania (9fQa…kLmN) · do cofnięcia jeszcze 2 min\n• 10 USDC → 9fQa…kLmN · do cofnięcia jeszcze 2 h 10 min");
  assert.equal(F.timeLeft(0, "en"), "arriving now");
  assert.equal(F.timeLeft(3 * 86400 + 4 * 3600, "en"), "3 d 4 h");
  assert.equal(F.timeLeft(3600, "en"), "1 h");
});

test("secret check, languages, link codes", () => {
  assert.equal(F.checkSecret("s3cret", "s3cret"), true);
  assert.equal(F.checkSecret(["s3cret"], "s3cret"), true);
  assert.equal(F.checkSecret("s3cre", "s3cret"), false);
  assert.equal(F.checkSecret(undefined, "s3cret"), false);
  assert.equal(F.checkSecret("", ""), false);
  assert.equal(F.parseLang(" EN "), "en");
  assert.equal(F.parseLang("de"), null);
  assert.equal(F.langFromTelegram("pl-PL"), "pl");
  assert.equal(F.langFromTelegram(undefined), "en");
  assert.equal(F.isLinkCode("aB3dE6gH"), true);
  assert.equal(F.isLinkCode("bad code"), false);
});

test("handleNotify: disabled bot answers delivered 0; chats from payload or lookup", async () => {
  const sent = [];
  const deps = (send, lookup = async () => [{ chatId: "7", lang: "en" }]) => ({ secret: "x", webAppUrl: HTTP, send, lookupChats: lookup, status: () => ({}) });
  const n = { ...base, decision: "extend_max" };
  assert.deepEqual(await S.handleNotify(n, deps(null)), { ok: true, delivered: 0, skipped: "bot disabled" });
  const send = async (chatId, m) => { sent.push([chatId, m]); return chatId !== "bad"; };
  assert.deepEqual(await S.handleNotify({ ...n, chats: [{ chatId: "1", lang: "pl" }, { chatId: "bad", lang: "en" }] }, deps(send)), { ok: true, delivered: 1 });
  assert.match(sent[0][1].text, /Dane niepełne/);
  assert.match(sent[1][1].text, /Data incomplete/);
  assert.deepEqual(await S.handleNotify(n, deps(send)), { ok: true, delivered: 1 });
  assert.equal(sent[2][0], "7");
  assert.equal((await S.handleNotify({ ...n, type: "nope" }, deps(send))).delivered, 0);
});

test("HTTP /notify checks the secret", async () => {
  const srv = S.startServer(0, { secret: "s3cret", webAppUrl: HTTP, send: null, lookupChats: async () => [], status: () => ({ mode: "disabled" }) });
  await new Promise((r) => srv.once("listening", r));
  const url = `http://127.0.0.1:${srv.address().port}`;
  const post = (h) => fetch(`${url}/notify`, { method: "POST", headers: { "content-type": "application/json", ...h }, body: JSON.stringify({ ...base, decision: "max" }) });
  assert.equal((await post({})).status, 403);
  assert.equal((await post({ "x-internal-secret": "nope" })).status, 403);
  const ok = await post({ "x-internal-secret": "s3cret" });
  assert.equal(ok.status, 200);
  assert.deepEqual(await ok.json(), { ok: true, delivered: 0, skipped: "bot disabled" });
  assert.deepEqual(await (await fetch(`${url}/health`)).json(), { ok: true, mode: "disabled" });
  srv.close();
});

test("amounts carry the token they were sent in", () => {
  assert.equal(F.money(0.25, "pl", "SOL"), "0,25 SOL");
  assert.equal(F.money(1.123456789, "en", "SOL"), "1.1235 SOL");
  assert.equal(F.money(0.000912345, "en", "SOL"), "0.000912 SOL");
  assert.equal(F.money(400, "en"), "400 USDC", "old notifications without a symbol were USDC");
  const n = { type: "landed", pending: "P", owner: "O", recipient: "9fQaZZZZZZZZkLmN", amount: 2.5, symbol: "JUP" };
  assert.match(F.formatStatus(n, "en", "https://x").text, /2\.5 JUP → 9fQa…kLmN/);
});

test("a payment to a protected address: noticed, and later back in the wallet, not in Airlock", () => {
  const n = { type: "started", pending: "Pend111", owner: "Own111", recipient: "Reci1111111111pient", amount: 0.1, symbol: "SOL", label: "Ania <3", releaseTs: 1200 };
  const m = F.formatNotify(n, "pl", "https://airlock.test", 0);
  assert.match(m.text, /Mam Twój przelew/); assert.match(m.text, /0,1 SOL → Ania &lt;3/); assert.match(m.text, /20 min/);
  assert.deepEqual(m.reply_markup.inline_keyboard[0].map((b) => b.url), ["https://airlock.test/app/transfer/Pend111", "https://airlock.test/app/transfer/Pend111?cancel=1"]);
  for (const type of ["returned", "cancelled"]) {
    assert.match(F.formatNotify({ ...n, type, fromLane: true }, "pl", "https://airlock.test").text, /w Twoim portfelu/);
    assert.match(F.formatNotify({ ...n, type }, "pl", "https://airlock.test").text, /w Airlock/);
  }
});

test("a warning about the address: said in the chat language, with a way to cancel", () => {
  const n = { ...base, decision: "max", hypothesis: "H11_collects_from_strangers", headline: "Full protection time · Collects from strangers and never pays back", warning: "strong" };
  const pl = F.formatDecision(n, "pl", HTTPS, NOW);
  assert.match(pl.text, /^! <b>/);
  assert.match(pl.text, /Zbiera pieniądze od obcych i nic nie oddaje\nTen adres zachowuje się jak adresy oszustów/);
  assert.equal(pl.reply_markup.inline_keyboard[0].length, 2);
  assert.match(F.formatDecision({ ...n, dataComplete: false }, "en", HTTPS, NOW).text, /Collects from strangers.*\nThis address behaves like/, "a warning is not hidden by missing data");
  assert.match(F.formatDecision({ ...n, warning: "caution" }, "en", HTTPS, NOW).text, /^• <b>.*\n.*\n.*\nThis doesn't look like/);
  assert.equal(F.formatDecision({ ...n, warning: "none" }, "en", HTTPS, NOW).reply_markup.inline_keyboard[0].length, 1);
  const done = F.formatDecision({ ...n, decision: "refund", tx: "sig" }, "en", HTTPS, NOW);
  assert.equal(done.reply_markup.inline_keyboard[0].length, 1);
  assert.doesNotMatch(done.text, /Cancel unless/);
});
