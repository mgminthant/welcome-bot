import express from "express";
import { ALLOWED_UPDATES, createBot } from "./bot";
import { config, isChatAllowed } from "./config";
import { startKeepAlive } from "./keepAlive";

async function main() {
  const bot = createBot();
  const app = express();

  app.use(express.json());

  app.get("/", (_req, res) => {
    res.json({ ok: true, service: "welcome-bot" });
  });

  app.get("/health", (_req, res) => {
    res.json({ ok: true, ts: Date.now() });
  });

  /**
   * Send a message as the bot from outside Telegram (curl / Postman / your app).
   * Headers: X-Api-Secret: <SEND_API_SECRET>
   * Body: { "chatId": -100..., "text": "Hello" }
   */
  app.post("/api/send", async (req, res) => {
    if (!config.sendApiSecret) {
      res.status(503).json({ error: "SEND_API_SECRET is not configured" });
      return;
    }

    const secret = req.header("X-Api-Secret");
    if (secret !== config.sendApiSecret) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const chatId = req.body?.chatId;
    const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";

    if (chatId === undefined || chatId === null || !text) {
      res.status(400).json({ error: "chatId and text are required" });
      return;
    }

    const numericChatId = Number(chatId);
    if (!Number.isFinite(numericChatId)) {
      res.status(400).json({ error: "chatId must be a number" });
      return;
    }

    if (!isChatAllowed(numericChatId)) {
      res.status(403).json({ error: "chatId is not in ALLOWED_CHAT_IDS" });
      return;
    }

    try {
      const message = await bot.telegram.sendMessage(chatId, text);
      res.json({ ok: true, messageId: message.message_id });
    } catch (err) {
      console.error("POST /api/send failed:", err);
      res.status(500).json({ error: "Failed to send message" });
    }
  });

  if (config.useWebhook) {
    const path = `/telegram/${config.webhookSecret}`;
    const webhookFullUrl = `${config.webhookUrl}${path}`;

    app.use(bot.webhookCallback(path));

    app.listen(config.port, async () => {
      console.log(`HTTP listening on :${config.port}`);
      await bot.telegram.setWebhook(webhookFullUrl, {
        allowed_updates: [...ALLOWED_UPDATES],
        drop_pending_updates: true,
      });
      console.log(`Webhook set to ${webhookFullUrl}`);
      console.log(`allowed_updates: ${ALLOWED_UPDATES.join(", ")}`);
      startKeepAlive();
    });
  } else {
    app.listen(config.port, () => {
      console.log(`HTTP listening on :${config.port} (polling mode)`);
    });
    await bot.telegram.deleteWebhook({ drop_pending_updates: true });
    await bot.launch({
      allowedUpdates: [...ALLOWED_UPDATES],
    });
    console.log("Bot started with long polling");
    startKeepAlive();
  }

  const stop = (signal: string) => {
    console.log(`Received ${signal}, shutting down…`);
    bot.stop(signal);
    process.exit(0);
  };

  process.once("SIGINT", () => stop("SIGINT"));
  process.once("SIGTERM", () => stop("SIGTERM"));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
