import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_INSTANT_LIMIT, emptyBook, instantUsedUsd, listRecipients, lookalikeOf, parseBook, recordInstant, removeRecipient,
  saveRecipient, sendRoute, setTrust,
} from "../dist/index.js";

const NOW = 1_798_000_000;
const ANIA = "EJnzH26UzwJSKyx4LJEfVSWvKYfJ1JbMBBhtcCYgsSem";
const FAKE = "EJnQ7Rk5dYtW2pXbN8sVhGcMa3uZfLeT6oDjKrPi9Sem";
const BOB = "9RfTuwNMW684NjYCJXy5L3T7pFSbe42f3JqLpArxWFEJ";
const flight = (over = {}) => ({ recipient: ANIA, status: "landed", label: null, kind: 0, createdTs: NOW - 1000, isSelf: false, ...over });
const trusted = () => setTrust(emptyBook(), ANIA, "trusted", 1, NOW);
const ask = (over = {}) => sendRoute({ status: "trusted", amountUsd: 25, usedUsd: 0, limitUsd: 200, inWallet: true, warned: false, ...over });

test("trust needs a delivered transfer; blocking does not", () => {
  assert.equal(listRecipients(setTrust(emptyBook(), ANIA, "trusted", 0, NOW), []).length, 0);
  assert.equal(listRecipients(trusted(), [])[0].status, "trusted");
  assert.equal(listRecipients(setTrust(emptyBook(), ANIA, "blocked", 0, NOW), [])[0].status, "blocked");
});

test("status: in the air or cancelled is still new, delivered is known, never trusted by itself", () => {
  const status = (f) => listRecipients(emptyBook(), f)[0].status;
  assert.equal(status([flight({ status: "in_air" })]), "new");
  assert.equal(status([flight({ status: "cancelled" })]), "new");
  assert.equal(status([flight()]), "known");
  assert.equal(status([flight(), flight(), flight()]), "known");
});

test("the list joins saved people and history, skips sends to yourself, own name wins over the transfer's label", () => {
  const book = saveRecipient(emptyBook(), ANIA, { name: "Ania" }, NOW);
  const list = listRecipients(book, [flight({ label: "Someone else" }), flight({ status: "cancelled" }), flight({ recipient: BOB, label: "Bob" }), flight({ recipient: "self", isSelf: true })]);
  assert.deepEqual(list.map((r) => [r.name, r.arrived, r.cameBack, r.saved]), [["Ania", 1, 1, true], ["Bob", 1, 0, false]]);
});

test("changing a name keeps trust; removing forgets it", () => {
  const renamed = saveRecipient(trusted(), ANIA, { name: "Mama" }, NOW);
  assert.equal(renamed.people[0].trust, "trusted");
  assert.equal(removeRecipient(renamed, ANIA).people.length, 0);
});

test("only a trusted recipient within the limit is paid at once", () => {
  assert.deepEqual(ask(), { route: "instant" });
  assert.deepEqual(ask({ status: "new" }), { route: "wait", why: "new" });
  assert.deepEqual(ask({ status: "known" }), { route: "wait", why: "new" });
  assert.deepEqual(ask({ status: "blocked" }), { route: "blocked" });
  assert.deepEqual(ask({ warned: true }), { route: "wait", why: "warning" });
  assert.deepEqual(ask({ amountUsd: null }), { route: "wait", why: "price" });
  assert.deepEqual(ask({ amountUsd: NaN }), { route: "wait", why: "price" });
  assert.deepEqual(ask({ limitUsd: 0 }), { route: "wait", why: "off" });
  assert.deepEqual(ask({ inWallet: false }), { route: "wait", why: "funds" });
});

test("the limit covers a whole day per recipient, so small pieces do not get around it", () => {
  assert.deepEqual(ask({ amountUsd: 200 }), { route: "instant" });
  assert.deepEqual(ask({ amountUsd: 200.01 }), { route: "wait", why: "limit" });
  let book = recordInstant(trusted(), { sig: "a", address: ANIA, usd: 150, ts: NOW - 3600 });
  book = recordInstant(book, { sig: "old", address: ANIA, usd: 500, ts: NOW - 90_000 });
  book = recordInstant(book, { sig: "b", address: BOB, usd: 40, ts: NOW - 60 });
  assert.equal(instantUsedUsd(book, ANIA, NOW), 150);
  assert.deepEqual(ask({ amountUsd: 60, usedUsd: 150 }), { route: "wait", why: "limit" });
});

test("a lookalike of a known address is caught, the address itself and strangers are not", () => {
  assert.equal(lookalikeOf(FAKE, [BOB, ANIA]), ANIA);
  assert.equal(lookalikeOf(ANIA, [ANIA]), null);
  assert.equal(lookalikeOf(BOB, [ANIA]), null);
});

test("a damaged list never grants trust", () => {
  for (const bad of [null, "", "{", "[]", '{"v":2}', '{"v":1,"people":5}']) assert.deepEqual(parseBook(bad), emptyBook());
  const book = parseBook(JSON.stringify({ v: 1, limitUsd: 1e9, people: [{ address: "nope", trust: "trusted" }, { address: ANIA, trust: "yes", name: 5 }], instant: [{ sig: "x", address: ANIA, usd: -5, ts: 1 }] }));
  assert.equal(book.limitUsd, DEFAULT_INSTANT_LIMIT);
  assert.deepEqual(book.people, [{ address: ANIA, name: "", trust: "none", kind: 0, addedTs: 0 }]);
  assert.equal(book.instant.length, 0);
  assert.deepEqual(parseBook(JSON.stringify(trusted())), trusted());
});
