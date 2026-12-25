"use client";

import { sound } from "@/lib/sound";
import { Reveal, Scene, changeStep } from "@/components/Motion";
import Link from "next/link";
import { Suspense, useCallback, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useWallet } from "@solana/wallet-adapter-react";
import { PublicKey } from "@solana/web3.js";
import { ConnectGate, TopBar, useVaultOrHome } from "@/components/Shell";
import { FlightPath } from "@/components/FlightPath";
import { Skeleton } from "@/components/Skeleton";
import { Del, Plane, Tower } from "@/components/icons";
import { explainError, spendable, useAirlockActions, useHangar, MIN_SOL_SEND } from "@/lib/chain";
import { AssetTabs, useAssetChoice } from "@/components/AssetPicker";
import { RecipientCheckCard, useRecipientCheck } from "@/components/RecipientCheck";
import { cleanLabel, isNativeMint, transferDetailsMessage } from "@airlock/shared";
import { useT, type Key } from "@/lib/i18n";
import { isStable, short } from "@/lib/format";
import { chainNow } from "@/lib/clock";
import { api } from "@/lib/api";
import { signText } from "@/lib/sign";
import { haptic, useMainButton } from "@/lib/telegram";

export default function SendPage() {
  return (
    <Suspense>
      <SendInner />
    </Suspense>
  );
}

function SendInner() {
  const params = useSearchParams();
  const home = params.get("home") === "1";
  const mint = params.get("mint");
  const { t } = useT();
  return (
    <>
      <TopBar title={home ? t("moveToWallet") : t("send")} back="/app" />
      <ConnectGate>
        <Flow home={home} mint={mint} />
      </ConnectGate>
    </>
  );
}

function isAddress(s: string) {
  try { return PublicKey.isOnCurve(new PublicKey(s).toBytes()) || s.length >= 32; } catch { return false; }
}

function Flow({ home, mint }: { home: boolean; mint: string | null }) {
  const { t, duration, usd, token, decimal } = useT();
  const { publicKey, signMessage } = useWallet();
  const h = useHangar();
  const ok = useVaultOrHome(h.loading, !!h.vault);
  const actions = useAirlockActions();
  const router = useRouter();
  const [step, commitStep] = useState<0 | 1 | 2 | 3>(0);
  const setStep = useCallback((next: 0 | 1 | 2) => changeStep(next < step, () => commitStep(next)), [step]);
  const [amount, setAmount] = useState("0");
  const [to, setTo] = useState("");
  const [label, setLabel] = useState("");
  const [contact, setContact] = useState("");
  const [kind, setKind] = useState<0 | 1>(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Key | null>(null);
  const [done, setDone] = useState<{ pending: string; sig: string; at: number } | null>(null);

  // moving money home offers only what came back to Airlock
  const choices = home ? h.assets.filter((a) => a.vault > 0) : h.assets;
  const [asset, chooseAsset] = useAssetChoice(choices, mint);
  const pick = (m: string) => { if (m !== asset?.mint) setAmount("0"); chooseAsset(m); };
  const native = !!asset && isNativeMint(asset.mint);
  const stable = !!asset && (asset.stable || isStable(asset.symbol));
  const val = Number(amount);
  const recipient = home ? publicKey?.toBase58() ?? "" : to.trim();
  const validTo = useMemo(() => isAddress(recipient), [recipient]);
  const known = !home && kind === 0 ? contact.trim() : "";
  const contactErr: Key | null = !known ? null : !isAddress(known) ? "contactInvalid" : known === recipient ? "contactSame" : null;
  const check = useRecipientCheck({ recipient, kind, contact: known, ready: !home && step >= 1 && validTo && !contactErr });
  // A send can spend the wallet plus anything that came back to Airlock; moving home only what is in Airlock.
  const inVault = asset?.vault ?? 0;
  const available = !asset ? 0 : home ? inVault : spendable(asset) + inVault;
  const fromWallet = home ? 0 : Math.max(0, val - inVault);
  const tooMuch = val > available + 1e-9;
  const tooSmall = native && val > 0 && val < MIN_SOL_SEND;
  const amountOk = val > 0 && !tooMuch && !tooSmall;
  // dollar coins are typed in cents; other tokens as precisely as they go (at most 6 places on this keypad)
  const places = !asset ? 2 : stable ? 2 : Math.min(asset.decimals, 6);
  const usdValue = asset?.priceUsd && !stable ? val * asset.priceUsd : null;

  const press = (k: string) => {
    haptic("light"); sound("key");
    setAmount((a) => {
      if (k === "del") return a.length <= 1 ? "0" : a.slice(0, -1);
      if (k === ".") return a.includes(".") || places === 0 ? a : a + ".";
      if (a.includes(".") && a.split(".")[1]!.length >= places) return a;
      return a === "0" ? k : a.length > 12 ? a : a + k;
    });
  };

  // The name and the known address go to the agent, signed: the wallet's address is public, so it proves nothing.
  const [details, setDetails] = useState<null | "signing" | "failed" | "noSign">(null);
  const saveDetails = useCallback(async (pending: string, announced?: Promise<unknown>) => {
    if (!publicKey) return;
    if (!signMessage) { setDetails("noSign"); return; }
    setDetails("signing");
    try {
      const d = { owner: publicKey.toBase58(), pending, label: cleanLabel(label), contact: known, ts: Math.floor(Date.now() / 1000) };
      const signature = await signText(signMessage, transferDetailsMessage(d));
      await announced; // the agent must know the transfer before it can take details about it
      await api.label({ ...d, signature });
      setDetails(null);
    } catch { setDetails("failed"); }
  }, [publicKey, signMessage, label, known]);

  const submit = useCallback(async () => {
    setBusy(true); setErr(null);
    try {
      if (!asset) return;
      const r = await actions.takeOff(new PublicKey(recipient), amount, home ? 0 : kind, asset);
      haptic("success"); sound("success");
      setDone({ ...r, at: Math.floor(chainNow()) });
      commitStep(3);
      const announced = api.announce(r.pending, r.sig).catch(() => {});
      if (!home && (cleanLabel(label) || known)) void saveDetails(r.pending, announced);
    } catch (e) { setErr(explainError(e)); haptic("error"); sound("error"); } finally { setBusy(false); }
  }, [actions, recipient, amount, asset, home, kind, label, known, saveDetails]);

  const next = useCallback(() => {
    if (step === 0) setStep(home ? 2 : 1);
    else if (step === 1) setStep(2);
    else if (step === 2) void submit();
    else if (done) router.push(`/app/transfer/${done.pending}`);
  }, [step, home, submit, done, router]);
  useMainButton({
    text: step === 2 ? t("signTakeoff") : step === 3 ? t("viewFlight") : t("next"),
    onClick: next,
    disabled: step === 0 ? !amountOk : step === 1 ? !validTo || !!contactErr : false,
    busy,
    visible: !!h.vault,
  });

  if (h.loading) return <Skeleton kind="panel" rows={0} />;
  if (!ok || !asset) return null;
  const sym = asset.symbol;

  if (step === 3 && done)
    return (
      <div className="sent">
        <section className="card sent__card">
          <div className="row between">
            <span className="chip">{t("tookOff")}</span>
            <span className="muted" style={{ fontSize: 13 }}>{label || short(recipient)}</span>
          </div>
          <div className="review__amount num">{token(val, asset)}<small>{sym}</small></div>
          {h.vault && (
            <FlightPath
              createdTs={done.at}
              floorTs={done.at + h.vault.floorSecs}
              maxTs={done.at + h.vault.maxSecs}
              releaseTs={done.at + h.vault.maxSecs}
              status="in_air"
            />
          )}
          <p className="muted sent__note">{t("sentNote")}</p>
          <Reveal>{details && (
            <div className="note row between" role="status" style={{ marginTop: 12, gap: 12 }}>
              <span>{t(details === "signing" ? "detailsSign" : details === "failed" ? "detailsFailed" : "noSign")}</span>
              {details === "failed" && <button className="btn btn--soft btn--sm" onClick={() => void saveDetails(done.pending)}>{t("detailsRetry")}</button>}
            </div>
          )}</Reveal>
        </section>
        <Link transitionTypes={["forward"]} href={`/app/transfer/${done.pending}`} className="btn btn--primary btn--lg tg-hide" style={{ width: "100%" }}>{t("viewFlight")}</Link>
      </div>
    );

  return (
    <>
      <ol className="steps">
        {[t("amount"),t("recipient"),t("review")].map((label,i)=>home && i===1 ? null : (
          <li key={i} aria-current={i===step ? "step" : undefined} className={i<=step ? "on" : ""}>{label}</li>
        ))}
      </ol>

      <Scene id={step}><div>
      {step === 0 && (
        <>
          <div className="amount-display">
            <AssetTabs assets={choices} value={asset.mint} onChange={pick} balance={(a) => (home ? a.vault : spendable(a) + a.vault)} label={t("asset")} />
            <div className="amount-display__value num">{amount.replace(".", decimal)}<span className="cur">{sym}</span></div>
            {/* the dollar value of what is typed, right under it; the line stays for every non-dollar token so the keypad never jumps */}
            {usdValue !== null && <div className="amount-display__usd num">{val > 0 ? `${t("approxUsd")} $${usd(usdValue)}` : "\u00a0"}</div>}
            <div className="amount-display__sub num">
              {tooMuch ? <span style={{ color: "var(--return)" }}>{home ? t("insufficientParked") : t("insufficient")}</span>
                : tooSmall ? <span style={{ color: "var(--return)" }}>{t("minSol")}</span>
                : <>{t("availableToSend")}: {token(available, asset)} {sym}</>}
            </div>
            {native && !home && <div className="value-note">{t("solReserve")}</div>}
          </div>
          <div className="numpad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"].map((k) => (
              <button key={k} onClick={() => press(k)} aria-label={k === "del" ? t("deleteDigit") : k === "." ? decimal : k}>{k === "del" ? <Del /> : k === "." ? decimal : k}</button>
            ))}
          </div>
          <button className="btn btn--primary btn--lg btn--block tg-hide" disabled={!amountOk} onClick={() => setStep(home ? 2 : 1)}>{t("next")}</button>
        </>
      )}

      {step === 1 && (
        <div className="stack">
          <div className="field">
            <label htmlFor="to">{t("recipient")}</label>
            <input id="to" className="input mono" placeholder={t("address")} value={to} onChange={(e) => setTo(e.target.value)} autoComplete="off" spellCheck={false} />
          </div>
          <div className="field">
            <label htmlFor="label">{t("label")}</label>
            <input id="label" className="input" placeholder={t("labelPh")} value={label} onChange={(e) => setLabel(e.target.value)} />
          </div>
          <div className="field">
            <label>{t("whoIsIt")}</label>
            <div className="segmented">
              <button className="seg" aria-pressed={kind === 0} onClick={() => { if (kind !== 0) sound("select"); setKind(0); }}><strong>{t("person")}</strong><span>{t("personSub")}</span></button>
              <button className="seg" aria-pressed={kind === 1} onClick={() => { if (kind !== 1) sound("select"); setKind(1); }}><strong>{t("business")}</strong><span>{t("businessSub")}</span></button>
            </div>
          </div>
          <Reveal>{kind === 0 && (
            <div className="field">
              <label htmlFor="contact">{t("contactLabel")}</label>
              <input id="contact" className="input mono" placeholder={t("contactPh")} value={contact} onChange={(e) => setContact(e.target.value)} autoComplete="off" spellCheck={false} aria-invalid={!!contactErr} aria-describedby={contactErr ? "contact-err" : undefined} />
              {contactErr && <div id="contact-err" className="note note--bad" role="alert">{t(contactErr)}</div>}
            </div>
          )}</Reveal>
          <button className="btn btn--primary btn--lg btn--block tg-hide" disabled={!validTo || !!contactErr} onClick={() => setStep(2)}>{t("next")}</button>
          <button className="btn btn--ghost btn--block" onClick={() => setStep(0)}>{t("back")}</button>
        </div>
      )}

      {step === 2 && h.vault && (
        <div className="stack">
          <div className="card">
            <div className="hero__label" style={{ marginBottom: 6 }}>{t("review")}</div>
            <div className="review__amount num">{token(val, asset)}<small>{sym}</small></div>
            {usdValue !== null && <div className="muted num" style={{ fontSize: 14 }}>{t("approxUsd")} ${usd(usdValue)}</div>}
            <div className="muted" style={{ fontSize: 14, marginTop: 4 }}>{t("to")} {home ? t("walletBal") : (label || short(recipient, 6))}</div>
            <dl className="ticket__rows" style={{ marginTop: 14 }}>
              <div><dt>{t("recipient")}</dt><dd className="mono">{short(recipient, 6)}</dd></div>
              {!home && <div><dt>{t("whoIsIt")}</dt><dd>{kind === 0 ? t("person") : t("business")}</dd></div>}
              <div><dt>{t("windowRange")}</dt><dd className="num">{home ? duration(h.vault.maxSecs) : `${duration(h.vault.floorSecs)} – ${duration(h.vault.maxSecs)}`}</dd></div>
            </dl>
          </div>
          {!home && <RecipientCheckCard state={check} />}
          <div className="trust">
            <Tower size={20} />
            <span>{home ? t("fullWindowNote") : <>{t("tower")}: {duration(h.vault.maxSecs)}, {t("earlyIfHonest")}. {fromWallet > 0 ? t("fromWalletNote") + " " : ""}{t("trust")}</>}</span>
          </div>
          {!stable && !home && <div className="value-note">{t("valueMayChange")}</div>}
          <Reveal>{err && <div className="note note--bad">{t(err)}</div>}</Reveal>
          <button className="btn btn--primary btn--lg btn--block tg-hide" disabled={busy}
            onClick={submit}>
            <Plane /> {busy ? t("signing") : t("signTakeoff")}
          </button>
          <button className="btn btn--ghost btn--block" onClick={() => setStep(home ? 0 : 1)}>{t("back")}</button>
        </div>
      )}
      </div></Scene>
    </>
  );
}
