"use client";

import { useEffect, useMemo, type ReactNode } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { I18nProvider } from "@/lib/i18n";
import { IS_TEST, RPC_URL, RPC_WS } from "@/lib/config";
import { initTelegram } from "@/lib/telegram";

export function Providers({ children }: { children: ReactNode }) {
  // Phantom and other Wallet Standard wallets are detected automatically.
  // On test networks a local "test pilot" burner wallet is offered too.
  const wallets = useMemo(() => (IS_TEST ? [new UnsafeBurnerWalletAdapter()] : []), []);
  useEffect(() => initTelegram(), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed", wsEndpoint: RPC_WS }}>
      <WalletProvider wallets={wallets} autoConnect>
        <I18nProvider>{children}</I18nProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
