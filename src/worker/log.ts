import type { Notice } from "../shared/notice.ts";
import { journeys, noticePath, siteOrigin } from "../shared/site.ts";

export interface NoticeEvent {
  action: "Published" | "Updated" | "Withdrawn";
  item: Notice;
  id: string;
}

interface EmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

interface LogEmbed {
  author: { name: string; icon_url: string };
  title: string;
  url?: string;
  description?: string;
  color: number;
  fields: EmbedField[];
  timestamp: string;
}

const actionColors: Record<NoticeEvent["action"], number> = {
  Published: 0x2d9d73,
  Updated: 0xe0a235,
  Withdrawn: 0xcc4f57,
};

const logo = siteOrigin + "/railrelay-logo.png?v=2";
const maxEmbeds = 10;
const maxEmbedText = 6000;
const maxDescription = 4096;

function shorten(value: string, limit: number) {
  return value.length > limit ? value.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…" : value;
}

function markdownText(value: string) {
  return value.replace(/[\\*_|~\x60[\]<>]/g, "\\$&");
}

function route(item: Notice) {
  return item.from + " → " + item.to;
}

function dateField(item: Notice, inline = false): EmbedField {
  const name = item.effectiveFrom ? "Effective date" : item.rangeEnd ? "Journey window"
    : item.dates.length === 1 ? "Journey date" : "Journey dates";
  const dates = journeys(item, true);
  return { name, inline, value: markdownText(dates.length > 450 ? journeys(item) : dates) };
}

function reasonField(item: Notice): EmbedField[] {
  return item.reason ? [{ name: "Reason", value: shorten(markdownText(item.reason), 420) }] : [];
}

function baseEmbed(action: NoticeEvent["action"], title: string, fields: EmbedField[], timestamp: string): LogEmbed {
  return {
    author: { name: "RailRelay · " + action, icon_url: logo },
    title: shorten(title, 256),
    color: actionColors[action],
    fields,
    timestamp,
  };
}

function noticeEmbed(event: NoticeEvent, timestamp: string): LogEmbed {
  const { action, item, id } = event;
  const change = [item.change, item.impact].filter(Boolean).join(" · ");
  const fields: EmbedField[] = [
    { name: "Update type", value: item.status, inline: true },
    dateField(item, true),
    { name: "Service change", value: shorten(markdownText(change), 550) },
    ...reasonField(item),
  ];
  const timings = item.addedStops?.map(stop => stop.station + " · " +
    [stop.arrival?.time, stop.departure?.time].filter(Boolean).join(" → ")).join("\n");
  if (timings) fields.push({ name: "Stop timings (IST)", value: shorten(markdownText(timings), 400) });
  if (item.arrival) fields.push({ name: "Arrival", value: shorten(markdownText(item.arrival), 160), inline: true });

  const embed = baseEmbed(action, item.number + " · " + route(item), fields, timestamp);
  if (action !== "Withdrawn") embed.url = siteOrigin + noticePath(id);
  return embed;
}

function cancellationRow(event: NoticeEvent) {
  const number = event.action === "Withdrawn"
    ? event.item.number
    : "[" + event.item.number + "](" + siteOrigin + noticePath(event.id) + ")";
  return "**" + number + "** · " + shorten(markdownText(route(event.item)), 200);
}

function cancellationEmbeds(group: NoticeEvent[], timestamp: string): LogEmbed[] {
  const { action, item } = group[0];
  const fields = [dateField(item), ...reasonField(item)];
  const embeds: LogEmbed[] = [];
  let rows: string[] = [];
  let length = 0;
  function append() {
    const title = rows.length + (rows.length === 1 ? " train" : " trains") + " · Full cancellation";
    embeds.push({ ...baseEmbed(action, title, fields, timestamp), description: rows.join("\n") });
  }
  for (const event of group) {
    const row = cancellationRow(event);
    if (length + row.length + 1 > maxDescription) {
      append();
      rows = [];
      length = 0;
    }
    rows.push(row);
    length += row.length + 1;
  }
  append();
  return embeds;
}

function embedLength(embed: LogEmbed) {
  return embed.title.length + embed.author.name.length + (embed.description?.length ?? 0) +
    embed.fields.reduce((length, field) => length + field.name.length + field.value.length, 0);
}

export function logEmbeds(events: NoticeEvent[], timestamp: string): LogEmbed[][] {
  // Group only full cancellations with matching action, dates and reason.
  // Changes that differ by train retain their own card and destination link.
  const groups = new Map<string, NoticeEvent[]>();
  const orderedGroups: NoticeEvent[][] = [];
  for (const event of events) {
    const { action, item } = event;
    if (item.status === "Cancelled" && item.change === "Full route") {
      const key = JSON.stringify([action, item.dates, item.effectiveFrom, item.rangeEnd, item.tripCount, item.reason]);
      const existing = groups.get(key);
      if (existing) {
        existing.push(event);
        continue;
      }
      const group = [event];
      groups.set(key, group);
      orderedGroups.push(group);
    } else {
      orderedGroups.push([event]);
    }
  }

  const messages: LogEmbed[][] = [];
  let packet: LogEmbed[] = [];
  let length = 0;
  for (const group of orderedGroups) {
    const embeds = group.length === 1 ? [noticeEmbed(group[0], timestamp)] : cancellationEmbeds(group, timestamp);
    for (const embed of embeds) {
      const size = embedLength(embed);
      if (packet.length === maxEmbeds || length + size > maxEmbedText) {
        messages.push(packet);
        packet = [];
        length = 0;
      }
      packet.push(embed);
      length += size;
    }
  }
  if (packet.length) messages.push(packet);
  return messages;
}

export async function logChanges(env: Env, events: NoticeEvent[]) {
  const channel = env.DISCORD_LOG_CHANNEL_ID;
  if (!events.length || !env.DISCORD_BOT_TOKEN || !/^\d{17,20}$/.test(channel)) return;
  const endpoint = "https://discord.com/api/v10/channels/" + channel + "/messages";
  for (const embeds of logEmbeds(events, new Date().toISOString())) {
    try {
      const post = () => fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bot " + env.DISCORD_BOT_TOKEN },
        body: JSON.stringify({ embeds, allowed_mentions: { parse: [] } }),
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
