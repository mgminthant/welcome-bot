import type { Context, Telegraf } from "telegraf";
import { config, isChatAllowed } from "./config";

export function stripBotCommand(text: string, command: string): string {
  return text.replace(new RegExp(`^\\/${command}(?:@\\w+)?\\s*`, "i"), "").trim();
}

export function stripBroadcastCommand(text: string): string {
  return text.replace(/^\/(?:broadcast|boardcast)(?:@\w+)?\s*/i, "").trim();
}

/** Parse `-100123... message` or `@groupname message` from a private /say command. */
export function parseRemoteSay(body: string): {
  target: string | number;
  text: string;
} | null {
  const match = body.match(/^(-?\d+|@[A-Za-z0-9_]+)\s+([\s\S]+)$/);
  if (!match) return null;

  const [, targetRaw, text] = match;
  if (!text.trim()) return null;

  const target = /^-?\d+$/.test(targetRaw) ? Number(targetRaw) : targetRaw;
  return { target, text: text.trim() };
}

export function isAdmin(userId: number | undefined): boolean {
  return userId !== undefined && config.adminIds.has(userId);
}

export async function resolveChatId(
  telegram: Telegraf["telegram"],
  target: string | number,
): Promise<number> {
  if (typeof target === "number") return target;

  const chat = await telegram.getChat(target);
  return chat.id;
}

export async function sendToAllowedChat(
  ctx: Context,
  target: string | number,
  text: string,
): Promise<{ ok: true; chatId: number } | { ok: false; error: string }> {
  let chatId: number;
  try {
    chatId = await resolveChatId(ctx.telegram, target);
  } catch {
    return {
      ok: false,
      error:
        "Could not find that chat. Check the ID/username and make sure I'm in the group.",
    };
  }

  if (!isChatAllowed(chatId)) {
    return {
      ok: false,
      error: "That chat is not in ALLOWED_CHAT_IDS.",
    };
  }

  try {
    await ctx.telegram.sendMessage(chatId, text);
    return { ok: true, chatId };
  } catch (err) {
    console.error(`sendToAllowedChat failed for ${chatId}:`, err);
    return {
      ok: false,
      error: "Telegram rejected the message (permissions or chat access).",
    };
  }
}

export function getBroadcastChatIds(): number[] {
  if (!config.allowedChatIds || config.allowedChatIds.size === 0) {
    return [];
  }
  return [...config.allowedChatIds];
}

export async function broadcastMessage(
  ctx: Context,
  text: string,
): Promise<{ sent: number[]; failed: { chatId: number; error: string }[] }> {
  const chatIds = getBroadcastChatIds();
  const sent: number[] = [];
  const failed: { chatId: number; error: string }[] = [];

  for (const chatId of chatIds) {
    try {
      await ctx.telegram.sendMessage(chatId, text);
      sent.push(chatId);
    } catch (err) {
      console.error(`Broadcast failed for ${chatId}:`, err);
      failed.push({ chatId, error: "send failed" });
    }
  }

  return { sent, failed };
}
