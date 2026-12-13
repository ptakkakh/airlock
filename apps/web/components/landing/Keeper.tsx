"use client";

import { sound } from "@/lib/sound";
import { useEffect, useRef, type RefObject } from "react";
import { useT } from "@/lib/i18n";
import s from "./keeper.module.css";

export function Keeper({ scene, onReady }: { scene: RefObject<HTMLElement | null>; onReady: () => void }) {
  const host = useRef<HTMLButtonElement>(null);
  const { lang } = useT();
  useEffect(() => {
    const node = host.current!;
    const area = scene.current!;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let dispose: (() => void) | undefined;
    let version = 0;
    function load() {
      const current = ++version;
      dispose?.();
      const ready = () => { if (version === current) onReady(); };
      if (motion.matches) return ready();
      import("./model").then(({ mount }) => {
        if (version === current) {
          dispose = mount(node, area, ready);
          if (!dispose) ready(); // The poster is the final view without WebGL.
        }
      }).catch(ready);
    }
    load();
    motion.addEventListener("change", load);
    return () => { version++; motion.removeEventListener("change", load); dispose?.(); };
  }, [scene, onReady]);
  return <button ref={host} onClick={() => sound("keeper")} className={s.keeper} aria-label={lang === "pl" ? "Przywitaj Airlock" : "Say hi to Airlock"}>
    <span className={s.poster} aria-hidden><i/><i/><b/></span>
  </button>;
}
