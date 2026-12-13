"use client";

import { useRef, type ReactNode } from "react";
import { Keeper } from "./landing/Keeper";
import s from "@/app/landing.module.css";

export function Sky() {
  return (
    <div className="app-sky" aria-hidden>
      <div className={s.sun} />
      <div className={s.puffs}><i/><i/><i/><i/><i/><i/></div>
    </div>
  );
}

const ready = () => {};

export function Companion({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="companion" ref={ref}>
      {children}
      <Keeper scene={ref} onReady={ready}/>
    </div>
  );
}
