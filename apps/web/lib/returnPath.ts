// A transfer opened from a Telegram button may need the wallet first. The landing keeps the way back in `next`;
// only transfer pages are accepted, so a crafted link cannot send anyone elsewhere.
const TRANSFER = /^\/app\/transfer\/[1-9A-HJ-NP-Za-km-z]{32,44}(\?cancel=1)?$/;

export const connectUrl = (path: string) => (TRANSFER.test(path) ? `/?connect=1&next=${encodeURIComponent(path)}` : "/?connect=1");

export function returnPath(search: string): string {
  const next = new URLSearchParams(search).get("next") ?? "";
  return TRANSFER.test(next) ? next : "/app";
}
