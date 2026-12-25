"use client";

import { useEffect, useState } from "react";
import type { Decision } from "@airlock/shared";
import { Attribution } from "@/components/Brand";
import { Check } from "@/components/icons";
import { api, type RecipientCheck } from "@/lib/api";
import { conditionText, reportTitle, tidyNumbers } from "@/lib/agentCopy";
import { useT, type Key } from "@/lib/i18n";

export type CheckState = { status: "checking" } | { status: "failed" } | { status: "done"; result: RecipientCheck };

/** Ask the agent about the recipient as soon as the address is complete, so the answer is there before signing. */
export function useRecipientCheck(o: { recipient: string; kind: 0 | 1; contact: string; ready: boolean }): CheckState {
  const { recipient, kind, contact, ready } = o;
  const [state, setState] = useState<CheckState>({ status: "checking" });
  useEffect(() => {
    if (!ready) return;
    let current = true;
    setState({ status: "checking" });
    // typing or switching person/business should not ask several times
    const id = setTimeout(() => {
      api.check({ recipient, kind, contact }).then(
        (result) => { if (current) setState({ status: "done", result }); },
        () => { if (current) setState({ status: "failed" }); },
      );
    }, 400);
    return () => { current = false; clearTimeout(id); };
  }, [recipient, kind, contact, ready]);
  return state;
}

const ADVICE: Record<Decision, Key> = {
  shorten_floor: "checkOrdinary", half: "checkOrdinary", max: "checkUnknown", extend_max: "checkIncomplete",
  refund: "checkWarning", refund_pending: "checkWarning",
};

/** What was seen on the address counts even when something else could not be read. */
const adviceFor = ({ warning, complete, decision }: RecipientCheck): Key =>
  warning === "strong" ? "checkWarning" : warning === "caution" ? "checkCaution" : complete ? ADVICE[decision] : "checkIncomplete";

/** Strong warning signs: even a trusted recipient waits then. */
export const isWarning = (s: CheckState) => s.status === "done" && adviceFor(s.result) === "checkWarning";

/** The agent's answer on the review step. It informs; signing stays the sender's decision. */
export function RecipientCheckCard({ state }: { state: CheckState }) {
  const { t, lang } = useT();
  if (state.status !== "done")
    return <div className="card check" role="status"><strong>{t("checkTitle")}</strong><p className="check__advice">{t(state.status === "checking" ? "checking" : "checkUnavailable")}</p></div>;
  const { decision, complete, card } = state.result;
  const advice = adviceFor(state.result);
  // "Full protection time · Brand-new address": before the send only the second half says something about the recipient
  const finding = complete || advice === "checkWarning" ? reportTitle(card.headline, decision, lang).split(" · ").slice(1).join(" · ") : "";
  return (
    <div className="card check" role="status">
      <strong>{t("checkTitle")}{finding && `: ${finding}`}</strong>
      <p className={advice === "checkWarning" ? "note note--bad" : "check__advice"}>{t(advice)}</p>
      {card.lines.map((l, i) => (
        <div key={i} className="report__line">
          <span className={`report__tick ${l.pass ? "ok" : "no"}`}>{l.pass ? <Check size={13} /> : "–"}</span>
          <div>{tidyNumbers(conditionText(l.text, lang, l.pass) ?? t(l.pass ? "checkPassed" : "checkFailed"))}</div>
        </div>
      ))}
      {card.sources.heliusCalls
        ? <div className="attribution">{card.sources.heliusCalls} × Helius · {card.sources.rpcCalls} × Solana RPC</div>
        : <Attribution>{card.sources.coingeckoCalls} × CoinGecko · {card.sources.rpcCalls} × Solana RPC</Attribution>}
    </div>
  );
}
