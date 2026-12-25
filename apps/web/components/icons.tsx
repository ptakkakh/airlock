import type { SVGProps } from "react";

type P = SVGProps<SVGSVGElement> & { size?: number };
const base = (size = 22) => ({ width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.9, strokeLinecap: "round" as const, strokeLinejoin: "round" as const });

/** Send — an arrow leaving on a gentle climb. */
export const Plane = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M7 17 17 7M9 7h8v8" /></svg>
);
/** The money in transit: a solid point with a soft halo, drawn on the protection track. */
export const Jet = ({ size = 26, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...p}>
    <circle cx="12" cy="12" r="10" fill="currentColor" opacity=".16" />
    <circle cx="12" cy="12" r="5.5" fill="currentColor" />
    <circle cx="12" cy="12" r="2" fill="#fff" />
  </svg>
);
export const Cloud = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M7 18h10.5a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.6 9.1 4.5 4.5 0 0 0 7 18Z" /></svg>
);
/** Agent — a shield with a check. */
export const Tower = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
);
export const Send = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 19V5M5 12l7-7 7 7" /></svg>
);
export const Fuel = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 5v14M5 12h14" /></svg>
);
export const Home = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 5v14M19 12l-7 7-7-7" /></svg>
);
export const Hangar = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><rect x="3" y="6" width="18" height="13" rx="3" /><path d="M3 10h18M16 14.5h2" /></svg>
);
export const Radar = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><path d="M12 12 19 6" /><circle cx="16" cy="9" r="1" fill="currentColor" /></svg>
);
export const People = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><circle cx="9" cy="8.5" r="3.5" /><path d="M3 19.5c.5-3.3 2.9-5 6-5s5.5 1.7 6 5M16 5.3a3.3 3.3 0 0 1 0 6.4M18 14.9c1.7.7 2.7 2.2 3 4.6" /></svg>
);
export const Gear = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M4 7h10M18 7h2M4 17h4M12 17h8" /><circle cx="16" cy="7" r="2" /><circle cx="10" cy="17" r="2" /></svg>
);
export const Board = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M8 7h12M8 12h12M8 17h12" /><circle cx="4" cy="7" r=".8" fill="currentColor" /><circle cx="4" cy="12" r=".8" fill="currentColor" /><circle cx="4" cy="17" r=".8" fill="currentColor" /></svg>
);
export const Back = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M15 5l-7 7 7 7" /></svg>
);
export const Clock = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
);
export const Close = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} strokeWidth={2.4} {...p}><path d="M6 6l12 12M18 6 6 18" /></svg>
);
export const Check = ({ size = 16, ...p }: P) => (
  <svg {...base(size)} strokeWidth={2.6} {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
);
export const Return = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>
);
export const Shield = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M12 3 5 6v6c0 4.4 3 7.6 7 9 4-1.4 7-4.6 7-9V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
);
export const Telegram = ({ size = 20, ...p }: P) => (
  <svg width={size} height={size} viewBox="0 0 24 24" {...p}><path fill="currentColor" d="M21.9 4.3 18.7 19.4c-.2 1-.9 1.3-1.7.8l-4.8-3.5-2.3 2.2c-.3.3-.5.5-1 .5l.3-4.9 8.9-8c.4-.3-.1-.5-.6-.2l-11 6.9L1.8 11.7c-1-.3-1-1 .2-1.5L20.6 3c.9-.3 1.6.2 1.3 1.3Z" /></svg>
);
export const Wallet = ({ size = 20, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M4 7a2 2 0 0 1 2-2h12v4" /><rect x="3" y="7" width="18" height="13" rx="3" /><circle cx="16.5" cy="13.5" r="1.2" fill="currentColor" /></svg>
);
export const Refresh = ({ size = 18, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" /></svg>
);
export const External = ({ size = 14, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" /></svg>
);
export const Del = ({ size = 22, ...p }: P) => (
  <svg {...base(size)} {...p}><path d="M9 6h11v12H9l-6-6 6-6Z" /><path d="m12.5 9.5 5 5M17.5 9.5l-5 5" /></svg>
);
