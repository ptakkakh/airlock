"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  emptyBook, instantUsedUsd, listRecipients, parseBook, recordInstant, removeRecipient, saveRecipient, setTrust,
  type FlightDto, type InstantSend, type RecipientBook, type RecipientView, type Trust,
} from "@airlock/shared";
import { CLUSTER } from "./config";

// The list lives in this browser, per wallet and network. The server never sees whom somebody trusts, and cannot
// slip an address in: a trusted entry is what lets money go out without waiting.

const NONE = emptyBook();
const cache = new Map<string, { json: string | null; book: RecipientBook }>();
const listeners = new Set<() => void>();

function read(key: string): RecipientBook {
  let json: string | null = null;
  try { json = localStorage.getItem(key); } catch { /* storage blocked: an empty list, so everything waits */ }
  const hit = cache.get(key);
  if (hit && hit.json === json) return hit.book;
  const book = parseBook(json);
  cache.set(key, { json, book });
  return book;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  addEventListener("storage", fn); // the same wallet open in another tab
  return () => { listeners.delete(fn); removeEventListener("storage", fn); };
}

const now = () => Math.floor(Date.now() / 1000);

export interface Recipients {
  book: RecipientBook;
  people: RecipientView[];
  find: (address: string) => RecipientView | undefined;
  usedUsd: (address: string) => number;
  /** Every change returns false when the browser refused to store it. */
  save: (address: string, change: { name?: string; kind?: 0 | 1 }) => boolean;
  trust: (address: string, trust: Trust) => boolean;
  remove: (address: string) => boolean;
  setLimit: (usd: number) => boolean;
  recordInstant: (send: Omit<InstantSend, "ts">) => boolean;
}

const NO_FLIGHTS: FlightDto[] = [];

export function useRecipients(flights: FlightDto[] = NO_FLIGHTS): Recipients {
  const { publicKey } = useWallet();
  const key = publicKey ? `airlock.recipients.${CLUSTER}.${publicKey.toBase58()}` : null;
  const book = useSyncExternalStore(subscribe, () => (key ? read(key) : NONE), () => NONE);
  const people = useMemo(() => listRecipients(book, flights), [book, flights]);

  const update = useCallback((change: (b: RecipientBook) => RecipientBook) => {
    if (!key) return false;
    try { localStorage.setItem(key, JSON.stringify(change(read(key)))); } catch { return false; }
    listeners.forEach((fn) => fn());
    return true;
  }, [key]);

  return useMemo(() => {
    const find = (address: string) => people.find((p) => p.address === address);
    return {
      book, people, find,
      usedUsd: (address) => instantUsedUsd(book, address, now()),
      save: (address, change) => update((b) => saveRecipient(b, address, change, now())),
      trust: (address, trust) => {
        const p = find(address);
        // keep the name known from the history, so the entry reads the same once it is saved
        return update((b) => setTrust(p?.name ? saveRecipient(b, address, { name: p.name, kind: p.kind }, now()) : b, address, trust, p?.arrived ?? 0, now()));
      },
      remove: (address) => update((b) => removeRecipient(b, address)),
      setLimit: (limitUsd) => update((b) => ({ ...b, limitUsd })),
      recordInstant: (send) => update((b) => recordInstant(b, { ...send, ts: now() })),
    };
  }, [book, people, update]);
}
