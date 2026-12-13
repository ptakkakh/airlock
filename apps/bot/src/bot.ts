// grammY bot: /start <code>, /status, /unlink, /lang, /help. Long polling.
// The bot never signs for the user and never offers "release now".

import { Bot, type Context } from "grammy";
import { formatFlights, isLinkCode, langFromTelegram, openAppKeyboard, parseLang, TEXT, type Lang } from "./format.js";
import type { WorkerClient } from "./worker.js";

export function createBot(token: string, w: WorkerClient, webAppUrl: string): Bot {
  const bot = new Bot(token);
  const html = { parse_mode: "HTML" as const, link_preview_options: { is_disabled: true } };

  // chat language: stored setting, else the user's Telegram language
  const langOf = async (ctx: Context): Promise<{ lang: Lang; owners: string[] }> => {
    const fallback = langFromTelegram(ctx.from?.language_code);
    try {
      const c = await w.chat(String(ctx.chat!.id));
      return { lang: c.lang ?? fallback, owners: c.owners };
    } catch { return { lang: fallback, owners: [] }; }
  };

  // only private chats: links and notifications are personal
  bot.use(async (ctx, next) => { if (ctx.chat?.type === "private") await next(); });

  bot.command("start", async (ctx) => {
    const code = (ctx.match ?? "").trim();
    const { lang } = await langOf(ctx);
    if (!code || !isLinkCode(code)) return void ctx.reply(TEXT[lang].welcome, { reply_markup: openAppKeyboard(lang, webAppUrl) });
    const r = await w.claim(code, String(ctx.chat.id), langFromTelegram(ctx.from?.language_code));
    if (!r.ok) return void ctx.reply(TEXT[lang].claimErr[r.error], { reply_markup: openAppKeyboard(lang, webAppUrl) });
    const after = await langOf(ctx);
    await ctx.reply(TEXT[after.lang].linked(r.owner), { ...html, reply_markup: openAppKeyboard(after.lang, webAppUrl) });
  });

  bot.command("status", async (ctx) => {
    const { lang, owners } = await langOf(ctx);
    if (!owners.length) return void ctx.reply(TEXT[lang].notLinked);
    try {
      const all = (await Promise.all(owners.map((o) => w.flights(o)))).flat();
      await ctx.reply(formatFlights(all, lang), { ...html, reply_markup: openAppKeyboard(lang, webAppUrl) });
    } catch {
      await ctx.reply(TEXT[lang].claimErr.down);
    }
  });

  bot.command("unlink", async (ctx) => {
    const { lang, owners } = await langOf(ctx);
    if (!owners.length) return void ctx.reply(TEXT[lang].notLinked);
    try { await w.unlink(String(ctx.chat.id)); await ctx.reply(TEXT[lang].unlinked); } catch { await ctx.reply(TEXT[lang].claimErr.down); }
  });

  bot.command("lang", async (ctx) => {
    const want = parseLang(ctx.match);
    const { lang } = await langOf(ctx);
    if (!want) return void ctx.reply(TEXT[lang].langUsage);
    try { await w.setLang(String(ctx.chat.id), want); await ctx.reply(TEXT[want].langSet); } catch { await ctx.reply(TEXT[lang].claimErr.down); }
  });

  bot.command("help", async (ctx) => {
    const { lang } = await langOf(ctx);
    await ctx.reply(TEXT[lang].help, { reply_markup: openAppKeyboard(lang, webAppUrl) });
  });

  bot.catch((e) => console.error("[bot]", e.error instanceof Error ? e.error.message : e.error));
  return bot;
}

export async function setCommands(bot: Bot) {
  const list = (l: Lang) => l === "pl"
    ? [{ command: "status", description: "Przelewy w drodze" }, { command: "lang", description: "Język: pl | en" }, { command: "unlink", description: "Odłącz ten czat" }, { command: "help", description: "Pomoc" }]
    : [{ command: "status", description: "Sends on the way" }, { command: "lang", description: "Language: pl | en" }, { command: "unlink", description: "Unlink this chat" }, { command: "help", description: "Help" }];
  await bot.api.setMyCommands(list("en"));
  await bot.api.setMyCommands(list("pl"), { language_code: "pl" });
}
