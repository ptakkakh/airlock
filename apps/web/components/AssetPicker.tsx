"use client";

import { useEffect, useState } from "react";
import type { TokenInfo } from "@airlock/shared";
import { sound } from "@/lib/sound";
import { useT } from "@/lib/i18n";
import { DEFAULT_MINT } from "@/lib/config";
import type { Asset } from "@/lib/chain";

const KEY = "airlock.asset";

/** The token the user is looking at or sending. Remembered between visits; a link may ask for one (?mint=). */
export function useAssetChoice(assets: Asset[], wanted?: string | null): [Asset | undefined, (mint: string) => void] {
  const [mint, setMint] = useState<string | null>(wanted ?? null);
  useEffect(() => { if (!wanted) setMint(localStorage.getItem(KEY)); }, [wanted]);
  const chosen = assets.find((a) => a.mint === mint) ?? assets.find((a) => a.mint === DEFAULT_MINT) ?? assets[0];
  const choose = (m: string) => {
    if (m !== chosen?.mint) sound("select");
    localStorage.setItem(KEY, m);
    setMint(m);
  };
  return [chosen, choose];
}

/** One row of tokens: symbol and the balance that matters on this screen. */
export function AssetTabs({ assets, value, onChange, balance, label }: {
  assets: Asset[];
  value: string | undefined;
  onChange: (mint: string) => void;
  balance: (a: Asset) => number;
  label: string;
}) {
  const { token } = useT();
  if (assets.length < 2) return null;
  return (
    <div className="asset-tabs" role="radiogroup" aria-label={label}>
      {assets.map((a) => (
        <button key={a.mint} type="button" role="radio" aria-checked={a.mint === value} title={a.name} onClick={() => onChange(a.mint)}>
          <TokenIcon token={a} />
          <strong>{a.symbol}</strong>
          <span className="num">{token(balance(a), a)}</span>
        </button>
      ))}
    </div>
  );
}

/** The token's icon, or its first letter in a circle when it has none (or the image fails to load). */
export function TokenIcon({ token, size = 20 }: { token: Pick<TokenInfo, "symbol" | "logo">; size?: number }) {
  const [broken, setBroken] = useState(false);
  if (token.logo && !broken) {
    // eslint-disable-next-line @next/next/no-img-element -- a 20 px remote icon; the image optimizer adds nothing here
    return <img className="token-icon" src={token.logo} alt="" width={size} height={size} loading="lazy" onError={() => setBroken(true)} />;
  }
  return <span className="token-icon token-icon--letter" style={{ width: size, height: size }} aria-hidden>{Array.from(token.symbol)[0]?.toUpperCase()}</span>;
}
