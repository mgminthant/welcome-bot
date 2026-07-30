import { config } from "./config";

/**
 * Hit our own public /health so Render's free tier idle timer resets.
 * Must use the public WEBHOOK_URL (not localhost) so Render counts inbound traffic.
 */
export function startKeepAlive(): void {
  if (!config.keepAliveEnabled) {
    console.log("Keep-alive disabled");
    return;
  }

  const base = config.webhookUrl || config.keepAliveUrl;
  if (!base) {
    console.warn(
      "Keep-alive skipped: set WEBHOOK_URL (or KEEP_ALIVE_URL) to your public Render URL",
    );
    return;
  }

  const url = `${base.replace(/\/$/, "")}/health`;
  const intervalMs = config.keepAliveMinutes * 60_000;

  const ping = async () => {
    try {
      const res = await fetch(url);
      console.log(`Keep-alive ${url} → ${res.status}`);
    } catch (err) {
      console.error("Keep-alive ping failed:", err);
    }
  };

  // First ping shortly after boot, then on an interval (< 15 min Render idle)
  setTimeout(() => {
    void ping();
  }, 30_000);

  setInterval(() => {
    void ping();
  }, intervalMs);

  console.log(
    `Keep-alive enabled: every ${config.keepAliveMinutes} min → ${url}`,
  );
}
