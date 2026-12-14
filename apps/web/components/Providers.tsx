"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider, useConnection } from "@solana/wallet-adapter-react";
import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { I18nProvider } from "@/lib/i18n";
import { IS_TEST, RPC_URL, RPC_WS } from "@/lib/config";
import { initTelegram } from "@/lib/telegram";
import { syncChainClock } from "@/lib/clock";

/** Reads Solana's clock once, so every "arrives in" counts down against the time the program uses. */
function ChainClock() {
  const { connection } = useConnection();
  useEffect(() => { void syncChainClock(connection); }, [connection]);
  return null;
}

export function Providers({ children }: { children: ReactNode }) {
  // Phantom and other Wallet Standard wallets are detected automatically.
  // On test networks a local "test pilot" burner wallet is offered too.
  const wallets = useMemo(() => (IS_TEST ? [new UnsafeBurnerWalletAdapter()] : []), []);
  useEffect(() => initTelegram(), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed", wsEndpoint: RPC_WS }}>
      <ChainClock />
      <WalletProvider wallets={wallets} autoConnect>
        <I18nProvider>{children}</I18nProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
