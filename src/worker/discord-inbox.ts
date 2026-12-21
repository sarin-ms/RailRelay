import { maxBulletinLength } from "../shared/notice.ts";
import { siteOrigin } from "../shared/site.ts";
import { discordAgent, noticeAttachment, readAttachment, type DiscordAttachment } from "./discord-message.ts";
import { logChanges, type NoticeEvent } from "./log.ts";
import { publish, type NoticeSubmission } from "./publish.ts";

const intakeChannel = "1582407324511895718";
const endpoint = "https://discord.com/api/v10/channels/" + intakeChannel + "/messages";
const snowflake = /^\d{17,20}$/;

interface ChannelMessage {
  id: string;
  type: number;
  channel_id: string;
  content: string;
  author: { id: string; bot?: boolean };
  webhook_id?: string;
  attachments: DiscordAttachment[];
}

function compareIds(left: string, right: string) {
  return left.length - right.length || left.localeCompare(right);
}

async function getMessages(headers: Headers, cursor?: string) {
  const params = new URLSearchParams({ limit: cursor === undefined ? "1" : "50" });
  if (cursor && cursor !== "0") params.set("after", cursor);
  const response = await fetch(endpoint + "?" + params, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("Discord history HTTP " + response.status);
  const messages = await response.json<ChannelMessage[]>();
  return messages.filter(item => item.channel_id === intakeChannel && snowflake.test(item.id));
}

async function importMessage(item: ChannelMessage, headers: Headers, env: Env) {
  const events: NoticeEvent[] = [];
  const submission: NoticeSubmission = { text: item.content, source: "", notices: [], errors: [] };
  const file = item.attachments.find(attachment => attachment.filename.toLowerCase().endsWith(".txt"));
  if (file || !item.content.trim()) {
    const attachment = await readAttachment(file);
    if ("error" in attachment) submission.errors.push(attachment.error);
    else submission.text = [item.content, attachment.text].filter(Boolean).join("\n\n");
  }
  if (new TextEncoder().encode(submission.text).length > maxBulletinLength) {
    submission.errors.push("Split this notice into smaller messages or files.");
  }
  const content = submission.errors.length
    ? "Nothing published. " + submission.errors.join(" ")
    : await publish(env.DB, item.id, submission, siteOrigin, events, env.AI);
  await logChanges(env, events);

  const response = await fetch(endpoint, {
    method: "POST", headers, body: noticeAttachment(content, submission, item.id),
    signal: AbortSignal.timeout(10000),
  });
  if (!response.ok) throw new Error("Discord inbox reply HTTP " + response.status);
}

export async function syncDiscordInbox(env: Env) {
  const contributors = new Set(env.DISCORD_CONTRIBUTORS?.split(",").map(id => id.trim()).filter(Boolean));
  if (!env.DISCORD_BOT_TOKEN || !contributors.size) return;
  const db = env.DB;
  const headers = new Headers({ Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "User-Agent": discordAgent });

  // Start at the end of an existing channel so old posts are never imported on setup.
  const state = await db.prepare("SELECT last_message FROM discord_inbox WHERE channel_id = ?")
    .bind(intakeChannel).first();
  if (!state) {
    const [latest] = await getMessages(headers);
    await db.prepare("INSERT OR IGNORE INTO discord_inbox (channel_id, last_message, checked_at) VALUES (?, ?, ?)")
      .bind(intakeChannel, latest?.id ?? "0", Date.now()).run();
    console.log("Discord intake initialized");
    return;
  }

  const now = Date.now();
  const lease = now + 300000;
  const claimed = await db.prepare(`
    UPDATE discord_inbox SET lease_until = ?
    WHERE channel_id = ? AND lease_until <= ? RETURNING last_message
  `).bind(lease, intakeChannel, now).first<{ last_message: string }>();
  if (!claimed) return;

  let cursor = claimed.last_message;
  let imported = 0;
  let checkedAt: number | null = null;
  try {
    const messages = (await getMessages(headers, cursor))
      .filter(item => compareIds(item.id, cursor) > 0)
      .sort((left, right) => compareIds(left.id, right.id));
    for (const item of messages) {
      if ((item.type === 0 || item.type === 19) && !item.author.bot && !item.webhook_id &&
          contributors.has(item.author.id) && (item.content.trim() || item.attachments.length)) {
        if (imported === 4) break;
        await importMessage(item, headers, env);
        imported++;
      }
      cursor = item.id;
    }
    checkedAt = Date.now();
  } finally {
    await db.prepare(`
      UPDATE discord_inbox SET last_message = ?, lease_until = 0, checked_at = coalesce(?, checked_at)
      WHERE channel_id = ? AND lease_until = ?
    `).bind(cursor, checkedAt, intakeChannel, lease).run();
  }
  if (imported) console.log("Discord intake replied to " + imported + " submissions");
}
