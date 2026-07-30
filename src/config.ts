import dotenv from "dotenv";

dotenv.config();

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required env var: ${name}`);
  }
  return value;
}

function parseAdminIds(raw: string | undefined): Set<number> {
  if (!raw?.trim()) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => Number(s))
      .filter((n) => Number.isFinite(n)),
  );
}

const keepAliveMinutes = Number(process.env.KEEP_ALIVE_MINUTES ?? 10);

export const config = {
  botToken: required("BOT_TOKEN"),
  port: Number(process.env.PORT ?? 3000),
  webhookUrl: process.env.WEBHOOK_URL?.replace(/\/$/, "") ?? "",
  webhookSecret: process.env.WEBHOOK_SECRET?.trim() || "webhook",
  welcomeMessage:
    process.env.WELCOME_MESSAGE?.trim() ||
    "Welcome to the group, {mention}! 👋",
  adminIds: parseAdminIds(process.env.ADMIN_IDS),
  sendApiSecret: process.env.SEND_API_SECRET?.trim() || "",
  /** Local/dev: use long polling when WEBHOOK_URL is empty */
  useWebhook: Boolean(process.env.WEBHOOK_URL?.trim()),
  /** Self-ping interval; Render free sleeps after ~15 min with no inbound traffic */
  keepAliveMinutes:
    Number.isFinite(keepAliveMinutes) && keepAliveMinutes > 0
      ? keepAliveMinutes
      : 10,
  keepAliveEnabled: process.env.KEEP_ALIVE_ENABLED !== "false",
  keepAliveUrl: process.env.KEEP_ALIVE_URL?.replace(/\/$/, "") ?? "",
};
