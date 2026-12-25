"use client";

import { installSound, sound } from "@/lib/sound";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import s from "./passage.module.css";

type CoveredAction = () => void;
const Passage = createContext({ active: false, enter: (_to?: string) => {}, flyThrough: (_covered: CoveredAction) => {} });
export const useCloudPassage = () => useContext(Passage);

// One compositor timeline across both pages. Data readiness never pauses it.
export function CloudPassage({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [covered, setCovered] = useState<CoveredAction | null>(null);
  const active = covered !== null;
  useEffect(installSound, []);
  const flyThrough = useCallback((action: CoveredAction) => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return action();
    sound("cloud");
    setCovered(() => action);
  }, []);
  const enter = useCallback((to = "/app") => flyThrough(() => router.push(to)), [flyThrough, router]);

  useEffect(() => {
    if (!covered) return;
    // Switch screens inside the opaque portion of the fly-through.
    const navigate = setTimeout(covered, 530);
    const fallback = setTimeout(() => setCovered(null), 1650);
    return () => { clearTimeout(navigate); clearTimeout(fallback); };
  }, [covered]);

  return <Passage.Provider value={{ active, enter, flyThrough }}>
    {children}
    {active && <div aria-hidden className={s.passage} data-phase="fly"
      onAnimationEnd={e => { if (e.target === e.currentTarget && !e.pseudoElement) setCovered(null); }}>
      <div/><div/>
    </div>}
  </Passage.Provider>;
}
