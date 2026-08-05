import { Telegraf, Context } from "telegraf";
import { message } from "telegraf/filters";
import type { User, ChatMember } from "telegraf/types";
import {
  broadcastMessage,
  isAdmin,
  parseRemoteSay,
  sendToAllowedChat,
  stripBotCommand,
  stripBroadcastCommand,
} from "./adminSend";
import { config, isChatAllowed } from "./config";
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

async function handleBroadcast(ctx: Context): Promise<void> {
  if (ctx.chat?.type !== "private") {
    await ctx.reply("Use /broadcast in a private chat with me.");
    return;
  }

  if (!isAdmin(ctx.from?.id)) {
    await ctx.reply("Only configured admins can use /broadcast.");
    return;
  }

  const msg = ctx.message;
  if (!msg || !("text" in msg) || !msg.text) {
    await ctx.reply("Send /broadcast with a text message.");
    return;
  }

  const text = stripBroadcastCommand(msg.text);
  if (!text) {
    await ctx.reply(
      "Usage: /broadcast your message here\n\nSends to every chat ID in ALLOWED_CHAT_IDS.",
    );
    return;
  }

  const targets = [...(config.allowedChatIds ?? [])];
  if (targets.length === 0) {
    await ctx.reply(
      "ALLOWED_CHAT_IDS is not set. Add group IDs on Render, redeploy, then try again.",
    );
    return;
  }

  await ctx.reply(`Broadcasting to ${targets.length} group(s)…`);

  const { sent, failed } = await broadcastMessage(ctx, text);
  const lines = [
    `Done. Sent: ${sent.length}/${targets.length}`,
    ...sent.map((id) => `✓ ${id}`),
    ...failed.map(({ chatId }) => `✗ ${chatId}`),
  ];
  await ctx.reply(lines.join("\n"));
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
        "• In a group: /say your text",
        "• In DM: /say -1001234567890 your text",
        "• In DM: /say @groupusername your text",
        "• In DM: /broadcast message to all ALLOWED_CHAT_IDS",
        "• Use /chatid in a group to get its ID",
      ].join("\n"),
    );
  });

  bot.help(async (ctx) => {
    await ctx.reply(
      [
        "Commands:",
        "/start — about this bot",
        "/help — this message",
        "/chatid — show this chat's ID (for ALLOWED_CHAT_IDS)",
        "",
        "In a group (admins):",
        "/say <text> — post as the bot in this group",
        "",
        "In private chat with me (admins):",
        "/say <chatId> <text> — send to one group by numeric ID",
        "/say @groupusername <text> — send to one public group",
        "/broadcast <text> — send to all IDs in ALLOWED_CHAT_IDS",
      ].join("\n"),
    );
  });

  bot.command("chatid", async (ctx) => {
    const chat = ctx.chat;
    if (chat.type === "private") {
      await ctx.reply(`Your user ID: ${ctx.from?.id ?? "unknown"}`);
      return;
    }

    const allowed = isChatAllowed(chat.id);
    const lines = [
      `Chat ID: \`${chat.id}\``,
      `Title: ${"title" in chat ? chat.title : "—"}`,
      config.allowedChatIds
        ? allowed
          ? "Status: allowed in this bot's config"
          : "Status: not in ALLOWED_CHAT_IDS — add this ID on Render and redeploy"
        : "Status: all groups allowed (ALLOWED_CHAT_IDS not set)",
    ];
    await ctx.reply(lines.join("\n"), { parse_mode: "Markdown" });
  });

  bot.command("say", async (ctx) => {
    if (!isAdmin(ctx.from?.id)) {
      await ctx.reply("Only configured admins can use /say.");
      return;
    }

    const chat = ctx.chat;
    const body = stripBotCommand(ctx.message.text, "say");

    // Private chat: /say <id|@username> <text>
    if (chat.type === "private") {
      const parsed = parseRemoteSay(body);
      if (!parsed) {
        await ctx.reply(
          [
            "Usage in private chat:",
            "/say -1001234567890 your message",
            "/say @groupusername your message",
          ].join("\n"),
        );
        return;
      }

      const result = await sendToAllowedChat(ctx, parsed.target, parsed.text);
      if (!result.ok) {
        await ctx.reply(`Failed: ${result.error}`);
        return;
      }

      await ctx.reply(`Sent to chat ${result.chatId}.`);
      return;
    }

    // Group chat: original /say <text> in this group
    if (!isChatAllowed(chat.id)) {
      await ctx.reply("This group is not in ALLOWED_CHAT_IDS.");
      return;
    }

    if (!body) {
      await ctx.reply("Usage: /say your message here");
      return;
    }

    try {
      await ctx.deleteMessage();
    } catch {
      // Bot may lack delete permission
    }

    await ctx.reply(body);
  });

  bot.command(["broadcast", "boardcast"], handleBroadcast);

  bot.on(message("new_chat_members"), async (ctx) => {
    const me = ctx.botInfo ?? (await ctx.telegram.getMe());
    const chatId = ctx.chat.id;
    const chatAllowed = isChatAllowed(chatId);

    for (const member of ctx.message.new_chat_members) {
      if (member.id === me.id) {
        const hint = chatAllowed
          ? "Make sure I'm an admin so I can see new joins."
          : "This group is not in ALLOWED_CHAT_IDS — add this chat ID on Render to enable welcomes.";
        await ctx.reply(`Thanks for adding me! ${hint}`);
        continue;
      }
      if (!chatAllowed) continue;
      await sendWelcome(ctx, member, chatId);
    }
  });

  bot.on("chat_member", async (ctx) => {
    const { old_chat_member, new_chat_member, chat } = ctx.chatMember;
    if (!isJoining(old_chat_member.status, new_chat_member.status)) return;
    if (!isChatAllowed(chat.id)) return;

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
    const allowed = isChatAllowed(chat.id);
    const note = allowed
      ? "I'll welcome new members from now on."
      : "This group is not in ALLOWED_CHAT_IDS — welcomes are disabled until you add this chat ID.";
    await ctx.telegram.sendMessage(
      chat.id,
      `Thanks for adding me as ${role}! ${note}`,
    );
  });

  bot.catch((err, ctx) => {
    console.error(`Bot error for update ${ctx.update.update_id}:`, err);
  });

  return bot;
}
