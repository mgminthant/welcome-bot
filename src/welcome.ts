import type { User } from "telegraf/types";

export function displayName(user: User): string {
  const parts = [user.first_name, user.last_name].filter(Boolean);
  return parts.join(" ") || user.username || "friend";
}

export function formatWelcome(template: string, user: User): string {
  const name = displayName(user);
  const username = user.username ? `@${user.username}` : name;
  const mention = `<a href="tg://user?id=${user.id}">${escapeHtml(name)}</a>`;

  return template
    .replaceAll("{name}", escapeHtml(name))
    .replaceAll("{username}", escapeHtml(username))
    .replaceAll("{mention}", mention);
}

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
