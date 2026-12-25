"use client";

import { conditionText, radioText, reportAdvice, reportTitle, txText, tidyNumbers } from "@/lib/agentCopy";
import { sound } from "@/lib/sound";
import { Reveal } from "@/components/Motion";
import { use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import type { FlightDto, RadioLine } from "@airlock/shared";
import { TopBar } from "@/components/Shell";
import { FlightPath } from "@/components/FlightPath";
import { StatusChip } from "@/components/FlightItem";
import { Attribution } from "@/components/Brand";
import { AfterTransfer } from "@/components/Recipients";
import { useRecipients } from "@/lib/recipients";
import { Check, External, Refresh, Return } from "@/components/icons";
import { api } from "@/lib/api";
import { chainFlight, explainError, useAirlockActions } from "@/lib/chain";
import { Skeleton } from "@/components/Skeleton";
import { useT, type Key } from "@/lib/i18n";
import { flightNo, short } from "@/lib/format";
import { solscanAccount, solscanTx, WORKER_URL } from "@/lib/config";
import { haptic } from "@/lib/telegram";
import { onChainClock } from "@/lib/clock";

export default function FlightPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { t, clock, token, lang } = useT();
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const actions = useAirlockActions();
  const [f, setF] = useState<FlightDto | null>(null);
  // this one transfer is history enough: whether it arrived decides if trust may be offered
  const list = useRecipients(useMemo(() => (f ? [f] : []), [f]));
  const [radio, setRadio] = useState<RadioLine[]>([]);
  const [online, setOnline] = useState(true);
  const [busy, setBusy] = useState<null | "back" | "recheck">(null);
  const [msg, setMsg] = useState<Key | null>(null);
  // the cancel button asks once, in the page: a browser confirm() is blocked inside Telegram and some wallets' browsers
  const [confirming, setConfirming] = useState(false);

  // Once the owner's cancel is confirmed on Solana the transfer is over, even if the worker has not seen the
  // refund yet: without this the page kept counting down with a Cancel button for a few more seconds.
  const cancelled = useRef(false);
  const settle = (next: FlightDto) => (cancelled.current && next.status === "in_air" ? { ...next, status: "cancelled" as const } : next);

  const load = useCallback(async () => {
    try {
      setF(settle(await api.flight(id)));
      setOnline(true);
    } catch {
      setOnline(false);
      const onChain = await chainFlight(connection, id);
      if (onChain) setF(settle(onChain));
    }
  }, [connection, id]);

  useEffect(() => {
    load();
    const iv = setInterval(load, 5000);
    api.radio(id).then(setRadio).catch(() => {});
    const stop = api.radioStream(id, (l) => setRadio((r) => (r.some((x) => x.ts === l.ts && x.text === l.text) ? r : [...r, l])));
    return () => { clearInterval(iv); stop(); };
  }, [id, load]);

  if (!f) return (<><TopBar title={flightNo(id)} back="/app" /><Skeleton kind="panel" rows={3} /></>);

  const isOwner = publicKey?.toBase58() === f.owner;
  const name = isOwner ? list.find(f.recipient)?.name : f.label;
  // opened from the Telegram "Cancel transfer" button: point at the one action, the owner still signs
  const wantCancel = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("cancel") === "1";
  const circling = f.decision === "extend_max" || f.decision === "refund_pending";
  const chainLines = radio.filter((l) => l.kind === "tx");
  const logLines = radio.filter((l) => l.kind !== "tx");

  return (
    <>
      <TopBar title={flightNo(f.pending)} back="/app" />

      <section className="card transfer-overview">
        <div className="row between" style={{ marginBottom: 4 }}>
          <span className="muted" style={{ fontSize: 13 }}>{name ? `${name} · ` : ""}<span className="mono">{short(f.recipient)}</span></span>
          <StatusChip f={f} />
        </div>
        <div className="row between" style={{ alignItems: "baseline", marginBottom: 18 }}>
          <div className="transfer-total num">{token(f.amount, f)} <small>{f.symbol}</small></div>
          <span className="chip chip--plain">{f.isSelf ? t("withdraw") : f.kind === 0 ? t("person") : t("business")}</span>
        </div>
        <FlightPath {...f} circling={circling} />
        {f.status === "in_air" && isOwner && (
          <>
          <Reveal>{wantCancel && <div className="note" style={{ marginTop: 16 }}>{t("cancelHint")}</div>}</Reveal>
          {confirming ? (
            <div className="cancel-confirm" role="alertdialog" aria-labelledby="cancel-confirm-q" style={{ marginTop: wantCancel ? 10 : 18 }}>
              <p id="cancel-confirm-q">{t(f.fromLane ? "turnBackConfirmWallet" : "turnBackConfirm")}</p>
              <div className="row" style={{ gap: 10 }}>
                <button className="btn btn--danger grow" disabled={busy !== null} autoFocus
                  onClick={async () => {
                    setBusy("back"); setMsg(null);
                    try { await actions.turnBack(f); cancelled.current = true; setF(settle(f)); haptic("warning"); sound("return"); setMsg(f.fromLane ? "returnedWallet" : "returned"); load(); } catch (e) { setMsg(explainError(e)); sound("error"); } finally { setBusy(null); setConfirming(false); }
                  }}>
                  <Return /> {busy === "back" ? "…" : t("turnBackYes")}
                </button>
                <button className="btn btn--soft" disabled={busy !== null} onClick={() => setConfirming(false)}>{t("turnBackKeep")}</button>
              </div>
            </div>
          ) : (
          <div className="row transfer-actions" style={{ marginTop: wantCancel ? 10 : 18, gap: 10 }}>
            <button className={`btn btn--danger grow${wantCancel ? " btn--focus" : ""}`} disabled={busy !== null}
              onClick={() => { setConfirming(true); haptic("light"); }}>
              <Return /> {t("turnBack")}
            </button>
            {online && (
              <button className="btn btn--soft" disabled={busy !== null}
                onClick={async () => { setBusy("recheck"); try { await api.recheck(f.pending); haptic("light"); sound("select"); } catch (e) { setMsg(explainError(e)); sound("error"); } finally { setBusy(null); } }}>
                <Refresh /> {busy === "recheck" ? "…" : t("recheck")}
              </button>
            )}
          </div>
          )}
          </>
        )}
        <Reveal>{msg && <div className="note" style={{ marginTop: 12 }}>{t(msg)}</div>}</Reveal>
        {isOwner && <AfterTransfer f={f} list={list} />}
      </section>

      <Reveal>{!online && <div className="trust" style={{ marginTop: 12 }}>{t("workerOff")}</div>}</Reveal>

      {/* Every section folds. Its heading carries a one-line answer, so a closed screen still reads:
          why this time, what happened on Solana, the agent's raw steps, the proof. */}
      <div className="folds">
        {f.card && (
          <Fold title={t("report")} hint={reportTitle(f.card.headline, f.decision, lang)} keepHint>
            {f.card.lines.map((l, i) => (
              <div key={i} className="report__line">
                <span className={`report__tick ${l.pass ? "ok" : "no"}`}>{l.pass ? <Check size={13} /> : "–"}</span>
                <div>{tidyNumbers(conditionText(l.text, lang, l.pass) ?? (l.pass ? t("checkPassed") : t("checkFailed")))}</div>
              </div>
            ))}
            <div className="trust" style={{ marginTop: 12 }}>{reportAdvice(f.card.advice, f.decision, lang)}</div>
            {lang === "pl" && <details className="source-text">
              <summary>{t("sourceText")}</summary>
              <div lang="en">{f.card.headline}{f.card.lines.map((l,i) => <p key={i}>{l.text}</p>)}{f.card.advice}</div>
            </details>}
          </Fold>
        )}

        {chainLines.length > 0 && (
          <Fold title={t("onChain")} hint={txText(chainLines[chainLines.length - 1], lang, clock)} count={chainLines.length}>
            <div className="chain-list">
              {chainLines.map((l, i) => (
                <div key={i} className="chain-list__row">
                  <span>{txText(l, lang, clock)}</span>
                  <time className="num">{clock(onChainClock(l.ts))}</time>
                  {l.meta?.sig ? <a className="chain-list__link" href={solscanTx(String(l.meta.sig))} target="_blank" rel="noreferrer">Solscan <External /></a> : <span />}
                </div>
              ))}
            </div>
            <p className="fold__note">{t("onChainSub")}</p>
          </Fold>
        )}

        <Fold title={f.card ? t("agentSteps") : t("radio")} hint={online && f.status === "in_air" ? t("liveTower") : undefined} count={logLines.length}>
          {logLines.length ? (
            <div className="radio">
              {logLines.map((l, i) => (
                <div key={i} className={`radio__line is-${l.kind}`}><time className="num">{clock(onChainClock(l.ts))}</time><span>{radioText(l, lang)}</span></div>
              ))}
            </div>
          ) : <div className="muted" style={{ fontSize: 14 }}>{t("radioSub")}</div>}
          {lang === "pl" && logLines.length > 0 && <details className="source-text">
            <summary>{t("sourceText")}</summary>
            <div lang="en">{radio.map((line,i) => <p key={i}>{clock(onChainClock(line.ts))} · {line.text}</p>)}</div>
          </details>}
        </Fold>

        <Fold title={t("blackBox")} hint={t("blackBoxSub")} keepHint>
          <div className="stack blackbox">
            <dl className="kv">
              <dt>{t("flightNo")}</dt><dd><a className="mono" href={solscanAccount(f.pending)} target="_blank" rel="noreferrer">{short(f.pending, 6)} <External /></a></dd>
              {f.lastTx && (<><dt>{t("transaction")}</dt><dd><a className="mono" href={solscanTx(f.lastTx)} target="_blank" rel="noreferrer">{short(f.lastTx, 6)} <External /></a></dd></>)}
            </dl>
            {f.evidenceHash ? (
              <>
                <div className="muted" style={{ fontSize: 12 }}>{t("onchain")}</div>
                <a className="hash" href={`${WORKER_URL}/evidence/${f.evidenceHash}.json`} target="_blank" rel="noreferrer">{f.evidenceHash}</a>
              </>
            ) : <div className="muted" style={{ fontSize: 13 }}>—</div>}
          </div>
        </Fold>
      </div>

      {/* the data source stays visible whatever is folded; CoinGecko is credited only when its data was used */}
      {f.card
        ? f.card.sources.heliusCalls
          ? <div className="attribution">{f.card.sources.heliusCalls} × Helius · {f.card.sources.rpcCalls} × Solana RPC</div>
          : <Attribution>{f.card.sources.coingeckoCalls} × CoinGecko · {f.card.sources.rpcCalls} × Solana RPC</Attribution>
        : radio.some((l) => l.kind === "call" && l.text.includes("CoinGecko")) && <Attribution />}

      <button className="btn btn--ghost btn--sm" style={{ marginTop: 18 }} onClick={async () => { await navigator.clipboard.writeText(`${location.origin}/arrivals/${f.pending}`); sound("select"); setMsg("copied"); }}>
        {t("copyLink")}
      </button>
    </>
  );
}

/** A section that folds; the heading shows a one-line answer so the closed state still says something. */
/** keepHint: the hint is the answer itself (not a preview of the body), so it stays when open. */
function Fold({ title, hint, count, open, keepHint, children }: { title: string; hint?: ReactNode; count?: number; open?: boolean; keepHint?: boolean; children: ReactNode }) {
  return (
    <details className="fold" open={open || undefined}>
      <summary onClick={() => sound("select")}>
        <span className="fold__head">
          <span className="fold__title">{title}{count != null && <span className="fold__count num">{count}</span>}</span>
          {hint && <span className={`fold__hint${keepHint ? " is-kept" : ""}`}>{hint}</span>}
        </span>
        <span className="fold__chevron" aria-hidden />
      </summary>
      <div className="fold__body">{children}</div>
    </details>
  );
}
