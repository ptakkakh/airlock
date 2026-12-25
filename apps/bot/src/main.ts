// Airlock Telegram bot: internal /notify server for the worker + grammY long polling.

import { BOT_DRY_RUN, BOT_PORT, INTERNAL_SECRET, TELEGRAM_BOT_TOKEN, WEB_APP_URL, WORKER_URL } from "./env.js";
import { createBot, setCommands } from "./bot.js";
import { isPublicUrl } from "./format.js";
import { startServer, type Send } from "./server.js";
import { workerClient } from "./worker.js";

const w = workerClient(WORKER_URL, INTERNAL_SECRET);
const bot = TELEGRAM_BOT_TOKEN ? createBot(TELEGRAM_BOT_TOKEN, w, WEB_APP_URL) : null;
let sent = 0;

const dryRunSend: Send = async (chatId, m) => {
  console.log("[bot dry-run] sendMessage", JSON.stringify({ chat_id: chatId, text: m.text, parse_mode: "HTML", reply_markup: m.reply_markup }));
  sent++;
  return true;
};
const realSend: Send | null = bot
  ? async (chatId, m) => {
      try {
        await bot.api.sendMessage(chatId, m.text, { parse_mode: "HTML", link_preview_options: { is_disabled: true }, reply_markup: m.reply_markup });
        sent++;
        return true;
      } catch (e) { console.warn(`[bot] send to ${chatId} failed: ${(e as Error).message}`); return false; }
    }
  : null;

const mode = BOT_DRY_RUN ? "dry-run" : bot ? "live" : "disabled";
startServer(BOT_PORT, {
  secret: INTERNAL_SECRET,
  webAppUrl: WEB_APP_URL,
  send: BOT_DRY_RUN ? dryRunSend : realSend,
  lookupChats: (owner) => w.chats(owner),
  status: () => ({ mode, polling: !!bot, sent }),
});
console.log(`[bot] internal server on :${BOT_PORT} · mode ${mode} · worker ${WORKER_URL} · web ${WEB_APP_URL}`);
if (INTERNAL_SECRET === "change-me") console.warn("[bot] INTERNAL_SECRET is the default — set a real one outside local dev");
if (!isPublicUrl(WEB_APP_URL)) console.log("[bot] WEB_APP_URL is a private address — messages go out without buttons");

if (!bot) {
  console.log("[bot] bot disabled: TELEGRAM_BOT_TOKEN not set (/notify still answers)");
} else {
  void setCommands(bot).catch((e) => console.warn("[bot] setMyCommands failed:", (e as Error).message));
  void bot.start({ onStart: (me) => console.log(`[bot] polling as @${me.username}`) }).catch((e) => console.error("[bot] polling stopped:", (e as Error).message));
  const stop = () => { void bot.stop(); setTimeout(() => process.exit(0), 500); };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
