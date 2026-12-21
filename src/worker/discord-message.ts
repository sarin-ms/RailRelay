import { maxBulletinLength } from "../shared/notice.ts";
import type { NoticeSubmission } from "./publish.ts";

export const discordAgent = "DiscordBot (https://github.com/sarin-ms/RailRelay, 0.1.0)";

export interface DiscordAttachment {
  filename: string;
  size: number;
  url: string;
}

export function message(content: string) {
  const text = content.length <= 2000 ? content : content.slice(0, 1920) +
    "\nReply shortened. Check the feed for all entries.";
  return { content: text, allowed_mentions: { parse: [], replied_user: false } };
}

export function noticeAttachment(content: string, submission: NoticeSubmission, replyTo?: string) {
  const filename = "railrelay-notice.json";
  const reference = replyTo ? {
    message_reference: { message_id: replyTo, fail_if_not_exists: false },
    nonce: replyTo,
    enforce_nonce: true,
  } : {};
  const form = new FormData();
  form.set("payload_json", JSON.stringify({ ...message(content), ...reference, attachments: [{ id: 0, filename }] }));
  const data = JSON.stringify({ schemaVersion: 1, ...submission, result: content }, null, 2) + "\n";
  form.set("files[0]", new Blob([data], { type: "application/json" }), filename);
  return form;
}

export async function readAttachment(file?: DiscordAttachment): Promise<{ text: string } | { error: string }> {
  if (!file || file.size > maxBulletinLength || !file.filename.toLowerCase().endsWith(".txt")) {
    return { error: "Attach a UTF-8 .txt file of up to 32 KB." };
  }
  const url = new URL(file.url);
  if (url.origin !== "https://cdn.discordapp.com") return { error: "Attach the text file directly in Discord." };
  const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
  if (response.status === 429 || response.status >= 500) throw new Error("Discord attachment HTTP " + response.status);
  if (!response.ok) return { error: "Couldn’t read that attachment. Please reattach it." };
  const text = await response.text();
  if (new TextEncoder().encode(text).length > maxBulletinLength) return { error: "Split this notice into smaller files." };
  return { text };
}
