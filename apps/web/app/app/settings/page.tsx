"use client";

import { sound } from "@/lib/sound";
import { Reveal } from "@/components/Motion";
import Link from "next/link";
import { useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useWallet } from "@solana/wallet-adapter-react";
import { ConnectGate, TopBar, useVaultOrHome } from "@/components/Shell";
import { Skeleton } from "@/components/Skeleton";
import { Shield, Telegram, Tower } from "@/components/icons";
import { explainError, useAirlockActions, useHangar } from "@/lib/chain";
import { useT, type Key } from "@/lib/i18n";
import { short } from "@/lib/format";
import { api } from "@/lib/api";
import { signText } from "@/lib/sign";
import { telegramLinkMessage } from "@airlock/shared";
import { solscanAccount } from "@/lib/config";
import { AgentSettingsCard } from "@/components/AgentSettings";

export default function SettingsPage() {
  const { t } = useT();
  return (
    <>
      <TopBar title={t("flightPlan")} back="/app" />
      <ConnectGate><Inner /></ConnectGate>
    </>
  );
}

function Inner() {
  const { t, duration, lang } = useT();
  const h = useHangar();
  const { publicKey, signMessage } = useWallet();
  const actions = useAirlockActions();
  const [msg, setMsg] = useState<Key | null>(null);
  const [link, setLink] = useState<{ code: string; url: string | null } | null>(null);
  const [linking, setLinking] = useState(false);
  // the wallet signs the request: whoever claims the code gets this wallet's notifications
  const linkTelegram = async () => {
    if (!publicKey) return;
    if (!signMessage) { setMsg("noSign"); sound("error"); return; }
    setLinking(true); setMsg(null);
    try {
      const owner = publicKey.toBase58(), ts = Math.floor(Date.now() / 1000);
      setLink(await api.telegramLink({ owner, ts, signature: await signText(signMessage, telegramLinkMessage({ owner, ts })) }));
    } catch (e) { setMsg(explainError(e)); sound("error"); } finally { setLinking(false); }
  };
  const ok = useVaultOrHome(h.loading, !!h.vault);
  if (h.loading) return <Skeleton kind="rows" rows={4} />;
  if (!ok || !h.vault) return null;
  const v = h.vault;
  const none = (p: PublicKey) => p.equals(PublicKey.default);

  return (
    <div className="stack enter">
      <p className="muted" style={{ margin: "0 4px", fontSize: 14, lineHeight: 1.5 }}>{t("flightPlanSub")}</p>
      <div className="card">
        <dl className="kv">
          <dt>{t("floor")}</dt><dd className="num">{duration(v.floorSecs)}</dd>
          <dt>{t("max")}</dt><dd className="num">{duration(v.maxSecs)}</dd>
          <dt>{t("vault")}</dt><dd><a className="mono" href={solscanAccount(h.vaultAddress!.toBase58())} target="_blank" rel="noreferrer">{short(h.vaultAddress!.toBase58())}</a></dd>
        </dl>
        <p className="muted" style={{ fontSize: 12, margin: "12px 0 0" }}>{t("fixedNote")}</p>
      </div>

      <div className="card">
        <div className="row between">
          <div className="row"><Tower /><div><strong>{t("tower")}</strong><div className="muted mono" style={{ fontSize: 12 }}>{none(v.agent) ? t("revoked") : short(v.agent.toBase58(), 6)}</div></div></div>
          {!none(v.agent) && (
            <button className="btn btn--danger btn--sm" onClick={async () => { try { await actions.revokeAgent(); sound("success"); h.refresh(); } catch (e) { setMsg(explainError(e)); sound("error"); } }}>{t("revoke")}</button>
          )}
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.45 }}>{t("trust")}</p>
      </div>

      <AgentSettingsCard />

      <div className="card">
        <div className="row between">
          <div className="row"><Shield /><div><strong>{t("guardKey")}</strong><div className="muted mono" style={{ fontSize: 12 }}>{none(v.guard) ? t("revoked") : short(v.guard.toBase58(), 6)}</div></div></div>
          {!none(v.guard) && (
            <button className="btn btn--danger btn--sm" onClick={async () => { try { await actions.revokeGuard(); sound("success"); h.refresh(); } catch (e) { setMsg(explainError(e)); sound("error"); } }}>{t("revoke")}</button>
          )}
        </div>
        <p className="muted" style={{ fontSize: 13, margin: "10px 0 0", lineHeight: 1.45 }}>
          {t("guardNote")}
        </p>
      </div>

      <div className="card">
        <div className="row between"><strong>{t("linkTelegram")}</strong><Telegram /></div>
        <p className="muted" style={{ fontSize: 13, margin: "8px 0 12px", lineHeight: 1.45 }}>{t("linkTelegramSub")}</p>
        {link ? (
          link.url ? <a className="btn btn--primary btn--block" href={link.url} target="_blank" rel="noreferrer"><Telegram /> {t("openBot")}</a>
            : <div className="mono" style={{ fontSize: 20, textAlign: "center" }}>/start {link.code}</div>
        ) : (
          <button className="btn btn--soft btn--block" disabled={linking} onClick={linkTelegram}><Telegram /> {linking ? t("signing") : t("linkTelegram")}</button>
        )}
      </div>
      <Reveal>{msg && <div className="note">{t(msg)}</div>}</Reveal>
      <Link className="story-link" href="/app/radar">{t("radar")} →</Link>
    </div>
  );
}
