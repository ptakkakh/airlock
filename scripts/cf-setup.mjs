// Helper for running the worker on Cloudflare. Reads the local .env and keys/*.json and never prints a value.
//   node scripts/cf-setup.mjs secrets            upload the secrets to the deployed worker (wrangler secret bulk)
//   node scripts/cf-setup.mjs dev-vars           write apps/worker/.dev.vars for `wrangler dev` (gitignored)
//   node scripts/cf-setup.mjs webhook <url>      point the Telegram bot at <url>/telegram/webhook and set its commands
//   node scripts/cf-setup.mjs webhook --delete   remove the webhook (the Node bot can long-poll again)
//   node scripts/cf-setup.mjs import <url> [db]  copy history (evidence, flights, Telegram links, ...) from the Node worker's SQLite
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const root = resolve(import.meta.dirname, "..");
const envFile = join(root, ".env");
const env = {};
for (const l of readFileSync(envFile, "utf8").split(/\r?\n/)) {
  const m = /^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/.exec(l);
  if (m && !l.trim().startsWith("#")) env[m[1]] = m[2].replace(/^["']|["']$/g, "");
}

const SECRET_NAMES = ["COINGECKO_API_KEY", "OPENROUTER_API_KEY", "TELEGRAM_BOT_TOKEN", "RPC_URL", "DATA_RPC_URL", "INTERNAL_SECRET", "SETTINGS_SECRET", "HEARTBEAT_URL"];

function collect() {
  const out = {};
  for (const k of SECRET_NAMES) {
    if (!env[k]) { console.warn(`  ! ${k} is not set in .env, skipped`); continue; }
    out[k] = env[k];
  }
  for (const [name, file] of [["AGENT_KEYPAIR_JSON", "agent"], ["CRANK_KEYPAIR_JSON", "crank"]]) {
    const p = join(root, "keys", `${file}.json`);
    if (!existsSync(p)) { console.warn(`  ! keys/${file}.json missing, skipped`); continue; }
    out[name] = JSON.stringify(JSON.parse(readFileSync(p, "utf8"))); // JSON array of bytes
  }
  if (!env.TELEGRAM_WEBHOOK_SECRET) {
    env.TELEGRAM_WEBHOOK_SECRET = randomBytes(24).toString("hex");
    appendFileSync(envFile, `\nTELEGRAM_WEBHOOK_SECRET=${env.TELEGRAM_WEBHOOK_SECRET}\n`);
  }
  out.TELEGRAM_WEBHOOK_SECRET = env.TELEGRAM_WEBHOOK_SECRET;
  return out;
}

const cmd = process.argv[2];
if (cmd === "secrets") {
  const secrets = collect();
  const dir = mkdtempSync(join(tmpdir(), "airlock-cf-"));
  const file = join(dir, "secrets.json");
  try {
    writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
    const r = spawnSync("npx", ["--yes", "wrangler@4", "secret", "bulk", file, "--name", "airlock-worker"], { cwd: join(root, "apps/worker"), stdio: "inherit", shell: true });
    if (r.status !== 0) process.exitCode = r.status ?? 1;
    else console.log(`uploaded ${Object.keys(secrets).length} secrets: ${Object.keys(secrets).join(", ")}`);
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else if (cmd === "dev-vars") {
  const secrets = collect();
  writeFileSync(join(root, "apps/worker/.dev.vars"), Object.entries(secrets).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  console.log("wrote apps/worker/.dev.vars (gitignored)");
} else if (cmd === "webhook") {
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN missing in .env");
  const api = async (method, body) => {
    const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
    const j = await r.json();
    console.log(method, j.ok ? "ok" : `failed: ${j.description}`);
    return j;
  };
  if (process.argv[3] === "--delete") await api("deleteWebhook", { drop_pending_updates: false });
  else {
    const url = process.argv[3];
    if (!url?.startsWith("https://")) throw new Error("usage: webhook https://<worker-host>");
    const secrets = collect();
    await api("setWebhook", { url: `${url.replace(/\/+$/, "")}/telegram/webhook`, secret_token: secrets.TELEGRAM_WEBHOOK_SECRET, allowed_updates: ["message"], drop_pending_updates: false });
    const list = (pl) => pl
      ? [{ command: "status", description: "Przelewy w drodze" }, { command: "lang", description: "Język: pl | en" }, { command: "unlink", description: "Odłącz ten czat" }, { command: "help", description: "Pomoc" }]
      : [{ command: "status", description: "Sends on the way" }, { command: "lang", description: "Language: pl | en" }, { command: "unlink", description: "Unlink this chat" }, { command: "help", description: "Help" }];
    await api("setMyCommands", { commands: list(false) });
    await api("setMyCommands", { commands: list(true), language_code: "pl" });
    const info = await api("getWebhookInfo");
    console.log("pending updates:", info.result?.pending_update_count, "last error:", info.result?.last_error_message ?? "none");
  }
} else if (cmd === "import") {
  const base = (process.argv[3] ?? "").replace(/\/+$/, "");
  const dbPath = resolve(process.argv[4] ?? join(root, "apps/worker/airlock.sqlite"));
  const { DatabaseSync } = await import("node:sqlite");
  const db = new DatabaseSync(dbPath, { readOnly: true });
  const post = async (table, rows) => {
    const r = await fetch(`${base}/internal/import`, { method: "POST", headers: { "content-type": "application/json", "x-internal-secret": env.INTERNAL_SECRET }, body: JSON.stringify({ table, rows }) });
    if (!r.ok) throw new Error(`${table}: HTTP ${r.status} ${await r.text().then((t) => t.slice(0, 120))}`);
  };
  for (const table of ["evidence", "flights", "radio", "owners", "tg_links", "tg_chats", "agent_settings"]) {
    let rows;
    try { rows = db.prepare(`SELECT * FROM ${table}`).all(); } catch { console.log(`${table}: not in this database`); continue; }
    let batch = [], size = 0, n = 0;
    const flush = async () => { if (batch.length) { await post(table, batch); n += batch.length; batch = []; size = 0; } };
    for (const row of rows) {
      const s = JSON.stringify(row).length;
      if (size + s > 600_000) await flush();
      batch.push(row); size += s;
    }
    await flush();
    console.log(`${table}: ${n} rows`);
  }
} else {
  console.log("usage: node scripts/cf-setup.mjs secrets | dev-vars | webhook <url|--delete> | import <url> [db]");
}
