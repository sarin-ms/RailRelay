import { parseNotices } from "./parse.ts";
import type { Notice } from "../shared/notice.ts";

const channel = "https://whatsapp.com/channel/0029VanyWdCF6smzRcEbbG2Z";

function sourceUrl(input: string) {
  if (!input.trim()) return channel;
  if (!URL.canParse(input)) return;
  const url = new URL(input);
  if (url.protocol !== "https:" || url.username || url.password || url.port) return;
  const fromChannel = ["www.whatsapp.com", "whatsapp.com"].includes(url.hostname)
    && url.pathname.startsWith(new URL(channel).pathname + "/");
  if (fromChannel || url.hostname.endsWith(".indianrailways.gov.in")) return url.href;
}

// Compare actual dates within the two windows. Two lists can have overlapping
// bounds yet no common date, e.g. the Monday and Friday services of one train.
const overlaps = `
  withdrawn IS NULL AND train = ?1
  AND (status = ?2 OR status = 'Cancelled' OR ?2 = 'Cancelled')
  AND first_date <= ?4 AND last_date >= ?3
  AND (
    (json_extract(payload, '$.rangeEnd') IS NOT NULL AND ?5 IS NOT NULL)
    OR EXISTS (
      SELECT 1 FROM json_each(?6) AS incoming, json_each(payload, '$.dates') AS current
      WHERE incoming.value = current.value
        OR (json_extract(payload, '$.rangeEnd') IS NOT NULL AND incoming.value BETWEEN first_date AND last_date)
        OR (?5 IS NOT NULL AND current.value BETWEEN ?3 AND ?4)
    )
  )`;

function statements(db: D1Database, item: Notice, id: string, source: string) {
  const args = [item.number, item.status, item.dates[0], item.rangeEnd ?? item.dates.at(-1)!,
    item.rangeEnd ?? null, JSON.stringify(item.dates)];
  const insert = db.prepare(`
    INSERT INTO notices (id, payload, source, published)
    SELECT ?7, ?8, ?9, ?10 WHERE NOT EXISTS (SELECT 1 FROM notices WHERE ${overlaps})
    ON CONFLICT(id) DO NOTHING
  `).bind(...args, id, JSON.stringify(item), source, new Date().toISOString());
  const existing = db.prepare(`SELECT id, payload FROM notices WHERE ${overlaps} LIMIT 1`).bind(...args);
  return [insert, existing];
}

export async function publish(db: D1Database, interaction: string, text: string, link: string, origin: string) {
  const source = sourceUrl(link);
  if (!source) return "Use a link to the WhatsApp channel post or an Indian Railways bulletin, or leave it blank.";
  const { notices, errors } = parseNotices(text);
  if (!notices.length) return errors.join("\n");
  const queries = notices.flatMap((item, index) => statements(db, item, interaction + "-" + index, source));
  const results = await db.batch<{ id: string; payload: string }>(queries);
  const replies: string[] = [];
  let published = 0;
  notices.forEach((item, index) => {
    const found = results[index * 2 + 1].results[0];
    if (!found) {
      replies.push(item.number + " · This submission was withdrawn.");
      return;
    }
    let status = "Check conflicting notice";
    if (results[index * 2].meta.changes) {
      published++;
      status = "Published";
    } else {
      const previous = JSON.parse(found.payload) as Notice;
      const comparable = previous.arrival ? item : { ...item, arrival: undefined };
      if (found.payload === JSON.stringify(comparable)) status = "Already published";
    }
    replies.push(item.number + " · " + status + " · <" + origin + "/?id=" + found.id + ">");
  });
  return [published + " published", ...replies, ...errors].join("\n");
}

export async function withdraw(db: D1Database, id: string) {
  const result = await db.prepare("UPDATE notices SET withdrawn = ? WHERE id = ? AND withdrawn IS NULL")
    .bind(new Date().toISOString(), id.trim()).run();
  return result.meta.changes ? "Notice withdrawn from RailRelay." : "No active notice found with that ID.";
}
