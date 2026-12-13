import { existsSync } from "node:fs";
import { resolve } from "node:path";

// load the repo-root .env (if present) without a dependency — same as apps/worker
for (const p of [resolve(process.cwd(), ".env"), resolve(process.cwd(), "../../.env")]) {
  if (existsSync(p)) {
    try { process.loadEnvFile(p); } catch { /* ignore malformed */ }
    break;
  }
}

const str = (k: string, d = "") => (process.env[k] ?? d).trim();

/** Never logged. Empty = bot disabled (the /notify endpoint still answers). */
export const TELEGRAM_BOT_TOKEN = str("TELEGRAM_BOT_TOKEN");
export const BOT_PORT = Number(str("BOT_PORT", "8788"));
export const WORKER_URL = str("WORKER_URL") || str("NEXT_PUBLIC_WORKER_URL") || "http://localhost:8790";
export const WEB_APP_URL = str("WEB_APP_URL", "http://localhost:3000").replace(/\/+$/, "");
export const INTERNAL_SECRET = str("INTERNAL_SECRET", "change-me");
/** 1 = log the would-be sendMessage payloads instead of calling Telegram (works without a token). */
export const BOT_DRY_RUN = str("BOT_DRY_RUN") === "1";
