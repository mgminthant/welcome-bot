import { Telegraf, Context } from "telegraf";
import { message } from "telegraf/filters";
import { config } from "./config";
import { formatWelcome } from "./welcome";

export function createBot(): Telegraf<Context> {
  const bot = new Telegraf(config.botToken);

  bot.start(async (ctx) => {
    await ctx.reply(
      [
        "I'm a group welcome bot.",
        "",
        "• Add me to a group",
        "• I welcome new members automatically",
        "• Admins can send a message with: /say your text here",
        "",
        "Tip: make me an admin if welcome events are unreliable.",
      ].join("\n"),
    );
  });

  bot.help(async (ctx) => {
    await ctx.reply(
      [
        "Commands:",
        "/start — about this bot",
        "/help — this message",
        "/say <text> — (admins) post a message as the bot in this chat",
      ].join("\n"),
    );
  });

  bot.command("say", async (ctx) => {
    const fromId = ctx.from?.id;
    if (!fromId || !config.adminIds.has(fromId)) {
      await ctx.reply("Only configured admins can use /say.");
      return;
    }

    const text = ctx.message.text.replace(/^\/say(?:@\w+)?\s*/i, "").trim();
    if (!text) {
      await ctx.reply("Usage: /say your message here");
      return;
    }

    // Delete the command so the chat only shows the bot message (best-effort)
    try {
      await ctx.deleteMessage();
    } catch {
      // Bot may lack delete permission
    }

    await ctx.reply(text);
  });

  bot.on(message("new_chat_members"), async (ctx) => {
    const me = ctx.botInfo ?? (await ctx.telegram.getMe());
    const newcomers = ctx.message.new_chat_members;

    for (const member of newcomers) {
      if (member.id === me.id) {
        await ctx.reply(
          "Thanks for adding me! I'll welcome new members from now on.",
        );
        continue;
      }
      if (member.is_bot) continue;

      const text = formatWelcome(config.welcomeMessage, member);
      await ctx.reply(text, { parse_mode: "HTML" });
    }
  });

  bot.catch((err, ctx) => {
    console.error(`Bot error for update ${ctx.update.update_id}:`, err);
  });

  return bot;
}
