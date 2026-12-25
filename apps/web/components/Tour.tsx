"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useT, type Key } from "@/lib/i18n";
import { sound } from "@/lib/sound";
import { haptic } from "@/lib/telegram";

/**
 * Help tour, opened from the "?" button: a precise ring on one real control at a time and a short note
 * pointing at it. Targets are marked with data-tour="…"; a target missing from the screen is skipped.
 */
const STEPS: { target: string; title: Key; body: Key }[] = [
  { target: "balance", title: "tourBalanceT", body: "tourBalanceB" },
  { target: "send", title: "tourSendT", body: "tourSendB" },
  { target: "activity", title: "tourActivityT", body: "tourActivityB" },
  { target: "policy", title: "tourPolicyT", body: "tourPolicyB" },
  { target: "people", title: "tourPeopleT", body: "tourPeopleB" },
];

export const TOUR_EVENT = "airlock:tour";

const find = (name: string) => document.querySelector<HTMLElement>(`[data-tour="${name}"]`);

type Ring = { top: number; left: number; width: number; height: number; radius: number };
const GAP = 5; // the ring sits just outside the element's own edge

export function Tour({ active, onClose }: { active: boolean; onClose: () => void }) {
  const { t } = useT();
  const [steps, setSteps] = useState<typeof STEPS>([]);
  const [i, setI] = useState(0);
  const [ring, setRing] = useState<Ring | null>(null);
  const [leaving, setLeaving] = useState(false);
  const next = useRef<HTMLButtonElement>(null);

  useLayoutEffect(() => {
    if (!active) return;
    setSteps(STEPS.filter((s) => find(s.target)));
    setI(0);
    setLeaving(false);
  }, [active]);

  const step = steps[i];

  const measure = useCallback(() => {
    const el = step && find(step.target);
    if (!el) return setRing(null);
    const r = el.getBoundingClientRect();
    // Follow the element's own corner radius so the ring hugs a pill as a pill and a block as a block.
    const own = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    setRing({ top: r.top - GAP, left: r.left - GAP, width: r.width + GAP * 2, height: r.height + GAP * 2, radius: Math.max(10, own + GAP) });
  }, [step]);

  useEffect(() => {
    if (!active || !step) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    find(step.target)?.scrollIntoView({ block: "center", behavior: reduce ? "instant" : "smooth" });
    let frames = 0, raf = 0;
    const follow = () => { measure(); if (++frames < 45) raf = requestAnimationFrame(follow); };
    raf = requestAnimationFrame(follow);
    addEventListener("resize", measure);
    addEventListener("scroll", measure, { passive: true });
    next.current?.focus({ preventScroll: true });
    return () => { cancelAnimationFrame(raf); removeEventListener("resize", measure); removeEventListener("scroll", measure); };
  }, [active, step, measure]);

  const close = useCallback(() => setLeaving(true), []);

  const go = useCallback((d: 1 | -1) => {
    const n = i + d;
    if (n < 0) return;
    if (n >= steps.length) { sound("close"); return close(); }
    sound(d > 0 ? "next" : "back"); haptic("light");
    setI(n);
  }, [i, steps, close]);

  useEffect(() => {
    if (!active) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      else if (e.key === "ArrowRight") go(1);
      else if (e.key === "ArrowLeft") go(-1);
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, [active, go, close]);

  if (!active || !step || typeof document === "undefined") return null;

  // The note sits under the ring when it fits, otherwise over it; its arrow points at the ring's centre.
  const vw = window.innerWidth, vh = window.innerHeight;
  const width = Math.min(320, vw - 24);
  const below = ring ? ring.top + ring.height + 12 + 200 < vh : true;
  const centre = ring ? ring.left + ring.width / 2 : vw / 2;
  const left = Math.min(Math.max(12, centre - width / 2), vw - width - 12);
  const arrow = Math.min(Math.max(22, centre - left), width - 22);
  const place = ring
    ? (below ? { top: ring.top + ring.height + 12 } : { bottom: vh - ring.top + 12 })
    : { top: vh / 2 - 100 };
  const last = i + 1 === steps.length;

  return createPortal(
    <div className={`tour${leaving ? " is-leaving" : ""}`} onAnimationEnd={(e) => { if (leaving && e.target === e.currentTarget) onClose(); }}>
      <div className="tour__scrim" onClick={close} />
      {ring && <div className="tour__ring" style={{ top: ring.top, left: ring.left, width: ring.width, height: ring.height, borderRadius: ring.radius }} />}
      <div
        key={i}
        className={`tour__note ${below ? "tour__note--below" : "tour__note--above"}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-title"
        aria-describedby="tour-body"
        style={{ ...place, left, width, ["--arrow" as string]: `${arrow}px` }}
      >
        <div className="tour__head">
          <h2 id="tour-title">{t(step.title)}</h2>
          <span className="tour__count num">{i + 1}/{steps.length}</span>
        </div>
        <p id="tour-body">{t(step.body)}</p>
        <div className="tour__actions">
          <button className="tour__close" onClick={close}>{t("tourClose")}</button>
          {i > 0 && <button className="tour__back" onClick={() => go(-1)}>{t("back")}</button>}
          <button ref={next} className="tour__next" onClick={() => go(1)}>{last ? t("tourDone") : t("next")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
