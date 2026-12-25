"use client";

import { sound } from "@/lib/sound";
import { addTransitionType, startTransition, useLayoutEffect, useRef, useState, ViewTransition, type ReactNode } from "react";

type DialogProps = {
  open: boolean;
  onDismiss: () => void;
  label: string;
  panelClass?: string;
  children: ReactNode;
};

export function MotionDialog({ open, onDismiss, label, panelClass = "sheet", children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [present, setPresent] = useState(false);

  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (open) {
      if (!node.open) {
        node.showModal();
        sound("open");
        node.querySelector<HTMLInputElement>("input:not([data-quiet])")?.focus({ preventScroll: true });
      }
      setPresent(true);
      return;
    }

    // Keep focus trapped until the actual exit finishes, even for a reversed transition.
    let cancelled = false;
    sound("close");
    const animations = node.firstElementChild?.getAnimations() ?? [];
    Promise.allSettled(animations.map(a => a.finished)).then(() => {
      if (cancelled) return;
      node.close();
      setPresent(false);
    });
    return () => { cancelled = true; };
  }, [open]);

  if (!open && !present) return null;
  return (
    <dialog ref={ref} className="motion-overlay" aria-label={label} data-open={open}
      onCancel={e => { e.preventDefault(); if (open) onDismiss(); }}
      onClick={e => { if (open && e.target === e.currentTarget) onDismiss(); }}>
      <div className={panelClass} inert={!open}>{children}</div>
    </dialog>
  );
}

export function changeStep(back: boolean, update: () => void, audible = true) {
  if (audible) sound(back ? "back" : "next");
  startTransition(() => {
    addTransitionType(back ? "backward" : "forward");
    update();
  });
}

export function Scene({ id, children, skipEnter }: { id: string | number; skipEnter?: boolean; children: ReactNode }) {
  return (
    <ViewTransition key={id} default="none"
      enter={skipEnter ? "none" : { default: "screen", forward: "advance", backward: "returning" }}
      exit={{ default: "screen", forward: "advance", backward: "returning" }}>
      {children}
    </ViewTransition>
  );
}

// Retain the last visible content while its space collapses.
export function Reveal({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [last, setLast] = useState<ReactNode>(null);
  const visible = Boolean(children);
  useLayoutEffect(() => {
    if (children) {
      setLast(children);
      return;
    }
    const node = ref.current;
    if (!node) return;
    let cancelled = false;
    Promise.allSettled(node.getAnimations().map(a => a.finished)).then(() => {
      if (!cancelled) setLast(null);
    });
    return () => { cancelled = true; };
  }, [children]);
  if (!visible && !last) return null;
  return (
    <div className="reveal" ref={ref} inert={!visible}>
      <div>{visible ? children : last}</div>
    </div>
  );
}
