"use client";

import { useEffect, useState } from "react";
import { Jet } from "./icons";
import { until } from "@/lib/format";
import { useT } from "@/lib/i18n";
import type { FlightStatus } from "@airlock/shared";

/** The send window drawn as a flight: departure → floor marker → arrival (release). */
export function FlightPath(props: {
  createdTs: number;
  floorTs: number;
  maxTs: number;
  releaseTs: number;
  status: FlightStatus;
  circling?: boolean;
  compact?: boolean;
}) {
  const { t, clock } = useT();
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(id);
  }, []);

  const { createdTs, floorTs, maxTs, releaseTs, status } = props;
  // once it has landed the whole track is the trip that happened; before that, the scale is the longest possible wait
  const span = Math.max(1, (status === "landed" ? releaseTs : maxTs) - createdTs);
  const pct = (ts: number) => Math.min(100, Math.max(0, ((ts - createdTs) / span) * 100));
  // the arrival marker sits at release_ts on the max scale; the plane flies toward it
  const arrival = pct(releaseTs);
  const progress =
    status === "landed" ? arrival : status === "returned" || status === "cancelled" ? pct(Math.min(now, releaseTs)) : Math.min(arrival, pct(now));
  const at = (p: number) => `calc(10px + (100% - 20px) * ${p / 100})`;

  const cls = [
    "flight",
    status === "landed" && "flight--landed",
    (status === "returned" || status === "cancelled") && "flight--returned",
    status === "in_air" && props.circling && "flight--circling",
  ].filter(Boolean).join(" ");

  return (
    <div className={cls}>
      <div className="flight__track" role="img" aria-label={`${t("window")}: ${clock(createdTs)} → ${clock(releaseTs)}`}>
        <div className="flight__line" />
        <div className="flight__done" style={{ width: `calc((100% - 20px) * ${progress / 100})` }} />
        <div className="flight__end flight__start" style={{ left: 10, transform: "translate(-50%, -50%)" }} />
        {status !== "landed" && pct(floorTs) > 6 && floorTs < maxTs && <div className="flight__floor" style={{ left: at(pct(floorTs)) }} title={t("floor")} />}
        <div className="flight__end" style={{ left: at(arrival) }} />
        <div className="flight__plane" style={{ left: at(progress) }}>
          <Jet size={props.compact ? 22 : 28} />
        </div>
      </div>
      {!props.compact && (
        <div className="flight__labels num">
          <span>{t("departed")} {clock(createdTs)}</span>
          <span>
            {status === "in_air" ? (
              <>
                {t("landsIn")} <b style={{ color: "var(--text)" }}>{until(releaseTs, now)}</b> · {clock(releaseTs)}
              </>
            ) : (
              clock(releaseTs)
            )}
          </span>
        </div>
      )}
    </div>
  );
}
