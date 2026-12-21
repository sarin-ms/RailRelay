import type { NoticeEvent } from "./log.ts";
import { parseWithFallback } from "./extract.ts";
import type { Notice } from "../shared/notice.ts";
import { noticePath } from "../shared/site.ts";

const channel = "https://whatsapp.com/channel/0029VanyWdCF6smzRcEbbG2Z";

export interface NoticeSubmission {
  text: string;
  source: string;
  notices: Notice[];
  errors: string[];
}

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
  train = ?1
  AND (
    CASE
      WHEN status = 'Service change' OR ?2 = 'Service change' THEN
        status = ?2 AND lower(json_extract(payload, '$.impact')) = lower(json_extract(?9, '$.impact'))
      WHEN status = 'Stop added' OR ?2 = 'Stop added' THEN
        status = ?2 AND EXISTS (
          SELECT 1 FROM json_each(payload, '$.addedStops') AS current, json_each(?9, '$.addedStops') AS incoming
          WHERE lower(json_extract(current.value, '$.station')) = lower(json_extract(incoming.value, '$.station'))
        )
      ELSE status = 'Cancelled' OR ?2 = 'Cancelled'
        OR (status = ?2 AND coalesce(json_type(payload, '$.stationTimings') = 'array', 0) = ?7)
    END
  )
  AND first_date <= ?4
  AND (last_date >= ?3 OR json_extract(payload, '$.effectiveFrom') = 1)
  AND (
    ((json_extract(payload, '$.rangeEnd') IS NOT NULL OR json_extract(payload, '$.effectiveFrom') = 1) AND ?5 IS NOT NULL)
    OR EXISTS (
      SELECT 1 FROM json_each(?6) AS incoming, json_each(payload, '$.dates') AS current
      WHERE incoming.value = current.value
        OR (json_extract(payload, '$.rangeEnd') IS NOT NULL AND incoming.value BETWEEN first_date AND last_date)
        OR (json_extract(payload, '$.effectiveFrom') = 1 AND incoming.value >= first_date)
        OR (?5 IS NOT NULL AND current.value BETWEEN ?3 AND ?4)
    )
  )`;

const activeOverlap = "withdrawn IS NULL AND " + overlaps;

// Contributors can intentionally replace a withdrawn notice. Automated imports must respect withdrawals.
export function noticeInsert(item: Notice, id: string, source: string, origin: "discord" | "automatic") {
  const end = item.effectiveFrom ? "9999-12-31" : item.rangeEnd;
  const args = [item.number, item.status, item.dates[0], end ?? item.dates.at(-1)!,
    end ?? null, JSON.stringify(item.dates), item.stationTimings?.length ? 1 : 0];
  const guard = origin === "automatic" ? overlaps : activeOverlap;
  const sql = `
    INSERT INTO notices (id, payload, source, published)
    SELECT ?8, ?9, ?10, ?11 WHERE NOT EXISTS (SELECT 1 FROM notices WHERE ${guard})
    ON CONFLICT(id) DO NOTHING
  `;
  return { sql, args: [...args, id, JSON.stringify(item), source, new Date().toISOString()] };
}

function statements(db: D1Database, item: Notice, id: string, source: string) {
  const { sql, args } = noticeInsert(item, id, source, "discord");
  const existing = db.prepare(`SELECT id, payload FROM notices WHERE ${activeOverlap} LIMIT 1`)
    .bind(...args.slice(0, 9));
  return [db.prepare(sql).bind(...args), existing];
}

function sameNotice(previous: Notice, incoming: Notice) {
  if (previous.arrival && incoming.arrival && previous.arrival !== incoming.arrival) return false;
  if (previous.stops && incoming.stops &&
      JSON.stringify(previous.stops) !== JSON.stringify(incoming.stops)) return false;
  const detailsWithoutTimetable = (item: Notice) => JSON.stringify({ ...item, arrival: undefined, stops: undefined });
  return detailsWithoutTimetable(previous) === detailsWithoutTimetable(incoming);
}

export async function publish(db: D1Database, interaction: string, submission: NoticeSubmission, origin: string,
  events: NoticeEvent[], ai?: Ai) {
  const source = sourceUrl(submission.source);
  if (!source) {
    const error = "Use a link to the WhatsApp channel post or an Indian Railways bulletin, or leave it blank.";
    submission.errors.push(error);
    return error;
  }
  const { notices, errors } = await parseWithFallback(submission.text, ai);
  Object.assign(submission, { notices, errors, source });
  if (!notices.length) return ["Nothing published. Check the following and retry /notice.", ...errors].join("\n");
  const queries = notices.flatMap((item, index) => statements(db, item, interaction + "-" + index, source));
  const results = await db.batch<{ id: string; payload: string }>(queries);
  const replies: string[] = [];
  let published = 0;
  let updated = 0;
  for (const [index, item] of notices.entries()) {
    const found = results[index * 2 + 1].results[0];
    if (!found) {
      replies.push(item.number + " · This submission was withdrawn.");
      continue;
    }
    let status = "Check conflicting notice";
    if (results[index * 2].meta.changes) {
      events.push({ action: "Published", item, id: found.id });
      published++;
      status = "Published";
    } else {
      const previous = JSON.parse(found.payload) as Notice;
      if (sameNotice(previous, item)) {
        status = "Already published";
        if ((!previous.stops && item.stops) || (!previous.arrival && item.arrival)) {
          const payload = JSON.stringify({ ...previous, stops: previous.stops ?? item.stops,
            arrival: previous.arrival ?? item.arrival });
          const write = await db.prepare(
            "UPDATE notices SET payload = ? WHERE id = ? AND payload = ? AND withdrawn IS NULL",
          ).bind(payload, found.id, found.payload).run();
          if (write.meta.changes) {
            events.push({ action: "Updated", item: JSON.parse(payload), id: found.id });
            updated++;
            status = "Details added";
          } else {
            status = "Notice changed, please submit again";
          }
        }
      }
    }
    replies.push(item.number + " · " + status + " · <" + origin + noticePath(found.id) + ">");
  }
  const summary = published + " published" + (updated ? ", " + updated + " updated" : "");
  const attention = errors.length ? ["Needs attention · retry only the affected sections with /notice."] : [];
  return [summary, ...attention, ...errors, ...replies].join("\n");
}

export async function withdraw(db: D1Database, id: string, events: NoticeEvent[]) {
  const result = await db.prepare("UPDATE notices SET withdrawn = ? WHERE id = ? AND withdrawn IS NULL RETURNING payload")
    .bind(new Date().toISOString(), id.trim()).first<{ payload: string }>();
  if (!result) return "No active notice found with that ID.";
  events.push({ action: "Withdrawn", item: JSON.parse(result.payload), id: id.trim() });
  return "Notice withdrawn from RailRelay.";
}
