// Texts a wallet signs to prove that a request comes from the owner. The web app builds and signs them, the
// worker rebuilds them from the request and checks the signature, so both sides must use these functions.

/** Names are one line and short, so the signed text has exactly one meaning. */
export const cleanLabel = (s: string) => [...s.replace(/\s+/g, " ").trim()].slice(0, 40).join("");

export const telegramLinkMessage = (o: { owner: string; ts: number }) =>
  `Airlock: send notifications about this wallet to my Telegram\nowner: ${o.owner}\nts: ${o.ts}`;

/** Ask the agent to watch a protected address. `kind`: 0 = a person, 1 = a business. */
export const laneMessage = (o: { owner: string; recipient: string; kind: 0 | 1; label: string; ts: number }) =>
  `Airlock: watch my protected address\nowner: ${o.owner}\nrecipient: ${o.recipient}\nkind: ${o.kind === 1 ? "business" : "person"}\nname: ${o.label}\nts: ${o.ts}`;

/** `contact` = a known earlier address of the recipient; empty when there is none. */
export const transferDetailsMessage = (o: { owner: string; pending: string; label: string; contact: string; ts: number }) =>
  `Airlock: details of my transfer\nowner: ${o.owner}\ntransfer: ${o.pending}\nname: ${o.label}\nknown address: ${o.contact}\nts: ${o.ts}`;
