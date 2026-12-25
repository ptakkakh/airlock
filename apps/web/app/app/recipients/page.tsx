"use client";

import { useState } from "react";
import { INSTANT_LIMITS, type RecipientView } from "@airlock/shared";
import { PublicKey } from "@solana/web3.js";
import { MotionDialog, Reveal } from "@/components/Motion";
import { ConnectGate, TopBar, useVaultOrHome } from "@/components/Shell";
import { RecipientRow, RecipientSheet } from "@/components/Recipients";
import { Skeleton } from "@/components/Skeleton";
import { Fuel } from "@/components/icons";
import { useHangar } from "@/lib/chain";
import { useRecipients, type Recipients } from "@/lib/recipients";
import { useT, type Key } from "@/lib/i18n";
import { sound } from "@/lib/sound";

export default function RecipientsPage() {
  const { t } = useT();
  return (
    <>
      <TopBar title={t("people")} />
      <ConnectGate><List /></ConnectGate>
    </>
  );
}

const GROUPS: { title: Key; has: RecipientView["status"][] }[] = [
  { title: "groupTrusted", has: ["trusted"] },
  { title: "groupOther", has: ["known", "new"] },
  { title: "groupBlocked", has: ["blocked"] },
];

function List() {
  const { t } = useT();
  const h = useHangar();
  const list = useRecipients(h.flights);
  const ok = useVaultOrHome(h.loading, !!h.vault);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState(false);
  if (h.loading) return <Skeleton kind="list" rows={4} />;
  if (!ok) return null;
  return (
    <div className="enter">
      {list.people.length === 0 && <div className="empty"><strong>{t("nobodyYet")}</strong><span>{t("nobodyYetSub")}</span></div>}
      {GROUPS.map((g) => {
        const people = list.people.filter((p) => g.has.includes(p.status));
        return people.length > 0 && (
          <section key={g.title} className="people-group">
            <div className="section-title"><h2>{t(g.title)}</h2><span>{people.length}</span></div>
            <div className="list">{people.map((r) => <RecipientRow key={r.address} r={r} onPick={() => setOpen(r.address)} />)}</div>
          </section>
        );
      })}
      <button className="btn btn--soft btn--block" style={{ marginTop: 18 }} onClick={() => setAdding(true)}><Fuel />{t("addAddress")}</button>

      <section className="instant-limit">
        <h2 id="limit-title">{t("instantLimit")}</h2>
        <p>{t("instantLimitSub")}</p>
        <div className="asset-tabs" role="radiogroup" aria-labelledby="limit-title">
          {INSTANT_LIMITS.map((usd) => (
            <button key={usd} type="button" role="radio" aria-checked={list.book.limitUsd === usd}
              onClick={() => { const saved = list.setLimit(usd); setFailed(!saved); sound(saved ? "select" : "error"); }}>
              <strong className="num">{usd ? `$${usd}` : t("limitOff")}</strong>
            </button>
          ))}
        </div>
        <Reveal>{failed && <div className="note note--bad" role="alert" style={{ marginTop: 12 }}>{t("listNotSaved")}</div>}</Reveal>
        <p className="instant-limit__where">{t("listLivesHere")}</p>
      </section>

      <RecipientSheet r={open ? list.find(open) ?? null : null} list={list} onClose={() => setOpen(null)} />
      <MotionDialog open={adding} onDismiss={() => setAdding(false)} label={t("addAddress")}>
        <Add list={list} onClose={() => setAdding(false)} onAdded={(address) => { setAdding(false); setOpen(address); }} />
      </MotionDialog>
    </div>
  );
}

function isAddress(s: string) {
  try { return new PublicKey(s).toBase58() === s; } catch { return false; }
}

function Add({ list, onClose, onAdded }: { list: Recipients; onClose: () => void; onAdded: (address: string) => void }) {
  const { t } = useT();
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [err, setErr] = useState<Key | null>(null);
  return (
    <form className="stack" onSubmit={(e) => {
      e.preventDefault();
      const a = address.trim();
      if (!isAddress(a)) return setErr("contactInvalid");
      if (!list.save(a, name.trim() ? { name } : {})) return setErr("listNotSaved");
      onAdded(a);
    }}>
      <div className="sheet__grip" />
      <button type="button" className="sheet-close" aria-label={t("tourClose")} onClick={onClose}>×</button>
      <h3>{t("addAddress")}</h3>
      <div className="field">
        <label htmlFor="add-address">{t("address")}</label>
        <input id="add-address" className="input mono" value={address} onChange={(e) => { setAddress(e.target.value); setErr(null); }} autoComplete="off" spellCheck={false} aria-invalid={!!err} />
      </div>
      <div className="field">
        <label htmlFor="add-name">{t("label")}</label>
        <input id="add-name" className="input" placeholder={t("labelPh")} value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
      </div>
      <Reveal>{err && <div className="note note--bad" role="alert">{t(err)}</div>}</Reveal>
      <button className="btn btn--primary btn--lg btn--block" disabled={!address.trim()}>{t("addToList")}</button>
    </form>
  );
}
