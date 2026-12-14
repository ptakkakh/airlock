"use client";

import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { SYSVAR_CLOCK_PUBKEY, type Connection } from "@solana/web3.js";

// Release times are Solana's unix clock, which can run minutes apart from this device's (devnet often does).
// Counting down against the device clock then shows "arrives in 22 min" for a 20-minute window.
// One read of the Clock sysvar per session gives the offset; every countdown uses device time + offset.
let offsetSecs = 0;
let synced: Promise<void> | null = null;

export function syncChainClock(connection: Connection): Promise<void> {
  synced ??= (async () => {
    try {
      // the Clock sysvar is the very clock the program stamps created_ts and release_ts with
      const info = await connection.getAccountInfo(SYSVAR_CLOCK_PUBKEY, "confirmed");
      if (info && info.data.length >= 40) {
        const unixTs = Number(new DataView(info.data.buffer, info.data.byteOffset, info.data.byteLength).getBigInt64(32, true));
        const d = unixTs - Date.now() / 1000;
        // ignore nonsense (a stalled local validator): only correct drift a clock could plausibly have
        if (Math.abs(d) < 6 * 3600) offsetSecs = d;
      }
    } catch { synced = null; /* try again on the next mount */ }
  })();
  return synced;
}

export const chainNow = () => Date.now() / 1000 + offsetSecs;

/** A time the worker stamped with its own wall clock, moved onto Solana's clock, so agent steps and on-chain
 *  rows line up with "sent" and "arrives at" (which the program stamps) instead of reading minutes earlier. */
export const onChainClock = (wallTs: number) => Math.round(wallTs + offsetSecs);

/** Solana's "now" in unix seconds, ticking every second. */
export function useChainNow(): number {
  const { connection } = useConnection();
  const [now, setNow] = useState(chainNow);
  useEffect(() => {
    let live = true;
    syncChainClock(connection).then(() => live && setNow(chainNow()));
    const id = setInterval(() => setNow(chainNow()), 1000);
    return () => { live = false; clearInterval(id); };
  }, [connection]);
  return now;
}
