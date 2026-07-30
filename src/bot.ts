import { Telegraf, Context } from "telegraf";
import { message } from "telegraf/filters";
import type { User, ChatMember } from "telegraf/types";
import { config } from "./config";
import { formatWelcome } from "./welcome";

/** Telegram does not include these in webhook defaults — without them, joins are missed. */
export const ALLOWED_UPDATES = [
  "message",
  "chat_member",
  "my_chat_member",
  "chat_join_request",
] as const;

const recentlyWelcomed = new Map<string, number>();
const WELCOME_DEDUPE_MS = 60_000;

function shouldSkipWelcome(chatId: number, userId: number): boolean {
  const key = `${chatId}:${userId}`;
  const now = Date.now();
  const prev = recentlyWelcomed.get(key);
  if (prev && now - prev < WELCOME_DEDUPE_MS) return true;
  recentlyWelcomed.set(key, now);
  return false;
}

function isJoining(oldStatus: ChatMember["status"], newStatus: ChatMember["status"]): boolean {
  const wasOut = oldStatus === "left" || oldStatus === "kicked";
  const isIn =
    newStatus === "member" ||
    newStatus === "restricted" ||
    newStatus === "administrator";
  return wasOut && isIn;
}

async function sendWelcome(
  ctx: Context,
  user: User,
  chatId: number,
): Promise<void> {
  if (user.is_bot) return;
  if (shouldSkipWelcome(chatId, user.id)) return;

  const text = formatWelcome(config.welcomeMessage, user);
  try {
    await ctx.telegram.sendMessage(chatId, text, { parse_mode: "HTML" });
    console.log(`Welcomed user ${user.id} in chat ${chatId}`);
  } catch (err) {
    console.error(`Failed to welcome user ${user.id} in chat ${chatId}:`, err);
    // Fallback without HTML if parse fails
    try {
      await ctx.telegram.sendMessage(
        chatId,
        formatWelcome(config.welcomeMessage, user).replace(/<[^>]+>/g, ""),
      );
    } catch (fallbackErr) {
      console.error("Welcome fallback also failed:", fallbackErr);
    }
  }
}

export function createBot(): Telegraf<Context> {
  const bot = new Telegraf(config.botToken);

  bot.start(async (ctx) => {
    await ctx.reply(
      [
        "I'm a group welcome bot.",
        "",
        "• Add me to a group and make me an admin",
        "• I welcome new members automatically",
        "• Admins can send a message with: /say your text here",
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

    try {
      await ctx.deleteMessage();
    } catch {
      // Bot may lack delete permission
    }

    await ctx.reply(text);
  });

  // Classic service message (still used in some groups)
  bot.on(message("new_chat_members"), async (ctx) => {
    const me = ctx.botInfo ?? (await ctx.telegram.getMe());
    const chatId = ctx.chat.id;

    for (const member of ctx.message.new_chat_members) {
      if (member.id === me.id) {
        await ctx.reply(
          "Thanks for adding me! Make sure I'm an admin so I can see new joins.",
        );
        continue;
      }
      await sendWelcome(ctx, member, chatId);
    }
  });

  // Reliable path for private/supergroups when bot is admin
  bot.on("chat_member", async (ctx) => {
    const { old_chat_member, new_chat_member, chat } = ctx.chatMember;
    if (!isJoining(old_chat_member.status, new_chat_member.status)) return;

    const user = new_chat_member.user;
    console.log(
      `chat_member join: ${user.id} (${user.username ?? user.first_name}) in ${chat.id}`,
    );
    await sendWelcome(ctx, user, chat.id);
  });

  bot.on("my_chat_member", async (ctx) => {
    const { old_chat_member, new_chat_member, chat } = ctx.myChatMember;
    if (!isJoining(old_chat_member.status, new_chat_member.status)) return;

    const role =
      new_chat_member.status === "administrator" ? "admin" : "member";
    await ctx.telegram.sendMessage(
      chat.id,
      `Thanks for adding me as ${role}! I'll welcome new members from now on.`,
    );
  });

  bot.catch((err, ctx) => {
    console.error(`Bot error for update ${ctx.update.update_id}:`, err);
  });

  return bot;
}
