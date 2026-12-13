"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";

/** Show a loading state only if the wait is noticeable: fast answers never flash a skeleton. */
export function useNoticeable(waiting: boolean, ms = 150) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!waiting) return setShown(false);
    const id = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(id);
  }, [waiting, ms]);
  return waiting && shown;
}

/** The page's own shape, breathing, in place of a spinner. Rows mirror .list-item; "rows" mirrors key/value lines. */
export function Skeleton({ kind = "list", rows = 3 }: { kind?: "list" | "rows" | "panel"; rows?: number }) {
  const { lang } = useT();
  const shown = useNoticeable(true);
  if (!shown) return <div className="skel-wait" aria-busy="true" />;
  return (
    <div className={`skel skel--${kind}`} role="status" aria-label={lang === "pl" ? "Wczytuję" : "Loading"}>
      {kind === "panel" && <><i className="skel__bar skel__bar--title" /><i className="skel__bar skel__bar--big" /><i className="skel__bar skel__bar--line" /></>}
      {Array.from({ length: rows }, (_, i) => kind === "list" ? (
        <div key={i} className="skel__row">
          <i className="skel__dot" />
          <div className="skel__lines"><i className="skel__bar" style={{ width: `${46 - i * 6}%` }} /><i className="skel__bar skel__bar--short" /></div>
          <i className="skel__bar skel__bar--amount" />
        </div>
      ) : (
        <div key={i} className="skel__row skel__row--kv"><i className="skel__bar" style={{ width: `${30 + (i % 2) * 10}%` }} /><i className="skel__bar skel__bar--amount" /></div>
      ))}
    </div>
  );
}
