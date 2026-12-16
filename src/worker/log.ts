import type { Notice } from "../shared/notice.ts";
import { journeys, noticePath, siteOrigin } from "../shared/site.ts";

export interface NoticeEvent {
  action: "Published" | "Updated" | "Withdrawn";
  item: Notice;
  id: string;
}

function format({ action, item, id }: NoticeEvent) {
  const dates = journeys(item, true);
  const link = action === "Withdrawn" ? "" : "\n<" + siteOrigin + noticePath(id) + ">";
  return "**" + action + " · " + item.number + " · " + item.status + "**\n" +
    item.from + " → " + item.to + "\n" + (item.change + " · " + item.impact).slice(0, 280) +
    "\n" + (dates.length > 450 ? journeys(item) : dates) + link;
}

export async function logChanges(env: Env, events: NoticeEvent[]) {
  const channel = env.DISCORD_LOG_CHANNEL_ID;
  if (!events.length || !env.DISCORD_BOT_TOKEN || !/^\d{17,20}$/.test(channel)) return;
  const endpoint = "https://discord.com/api/v10/channels/" + channel + "/messages";
  const messages: string[] = [];
  for (const event of events) {
    const entry = format(event);
    const previous = messages.at(-1);
    if (previous && previous.length + entry.length + 2 <= 2000) {
      messages[messages.length - 1] += "\n\n" + entry;
    } else messages.push(entry);
  }
  for (const content of messages) {
    try {
      const post = () => fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bot " + env.DISCORD_BOT_TOKEN },
        body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
        signal: AbortSignal.timeout(4000),
        redirect: "manual",
      });
      let response = await post();
      if (response.status === 429) {
        const { retry_after } = await response.json() as { retry_after: number };
        if (retry_after > 0 && retry_after <= 5) {
          await new Promise(resolve => setTimeout(resolve, Math.ceil(retry_after * 1000)));
          response = await post();
        }
      }
      if (!response.ok) console.error("Discord notice log failed", response.status);
    } catch {
      console.error("Discord notice log unavailable");
    }
  }
}
