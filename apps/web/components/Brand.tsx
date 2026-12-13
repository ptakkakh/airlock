import { useT } from "@/lib/i18n";
import Link from "next/link";
import { COINGECKO_URL } from "@airlock/shared";

export function Mark({ size = 21 }: { size?: number }) {
  return (
    <svg width={size} viewBox="0 0 44 40" fill="currentColor" aria-hidden>
      <path d="M1 34 16 5Q22-4 28 5L43 34Q45 39 39 39H34Q31 39 29 34L22 17 14 35Q13 39 9 39H4Q-1 39 1 34"/>
      <circle cx="22" cy="33" r="4.6"/>
    </svg>
  );
}

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand" aria-label="Airlock">
      <span className="brand__mark"><Mark /></span>
      Airlock
    </Link>
  );
}

/** CoinGecko attribution, placed right under the data it covers (per CoinGecko's attribution guide). */
export function Attribution({ children }: { children?: React.ReactNode }) {
  const { t } = useT();
  return (
    <div className="attribution">
      {children ? <>{children} · </> : null}
      <a href={COINGECKO_URL} target="_blank" rel="noreferrer">{t("powered")} CoinGecko API</a>
    </div>
  );
}

/** @deprecated kept for older imports; attribution now sits next to the data. */
export function CoinGeckoFooter() {
  return null;
}
