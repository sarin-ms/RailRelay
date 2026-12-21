import { syncReleases } from "./railway-sync.ts";
import type { Feed, Notice, PublishedNotice } from "../shared/notice.ts";
import { scheduleFor } from "./schedule.ts";
import { discord } from "./discord.ts";
import { syncDiscordInbox } from "./discord-inbox.ts";
import { noticePage, sitemap, termsPage } from "./search-pages.ts";

interface Row {
  id: string;
  journeyDate: string;
  archived: number;
  payload: string;
  published: string;
  source: string;
}

const noticesPerPage = 12;
const daysPerPage = 4;
const noticesPerDay = 4;

function publishedNotice({ id, journeyDate, archived, payload, published, source }: Row): PublishedNotice {
  return {
    ...JSON.parse(payload) as Notice,
    id, journeyDate, archived: Boolean(archived), published, source,
  };
}

async function getNotices(db: D1Database, params: URLSearchParams): Promise<Feed> {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const terms = ["withdrawn IS NULL"];
  const values: string[] = [];
  const query = params.get("q")?.trim().slice(0, 100);
  const date = params.get("date");
  const status = params.get("status");
  const id = params.get("id");
  const scope = params.get("scope");
  const group = id ? null : params.get("group");
  const grouped = !id && !group && params.get("grouped") === "1";
  if (group && group !== "ongoing" && !/^\d{4}-\d{2}-\d{2}$/.test(group)) {
    return { today, items: [], more: false };
  }

  if (id) {
    terms.push("id = ?");
    values.push(id);
  }
  if (query) {
    terms.push(`(instr(lower(train || ' ' || json_extract(payload, '$.name') || ' ' ||
      json_extract(payload, '$.from') || ' ' || json_extract(payload, '$.to') || ' ' ||
      coalesce(json_extract(payload, '$.via'), '') || ' ' || coalesce(json_extract(payload, '$.skipped'), '') || ' ' ||
      coalesce(json_extract(payload, '$.change'), '') || ' ' || coalesce(json_extract(payload, '$.impact'), '')),
      lower(?)) > 0
      OR EXISTS (SELECT 1 FROM json_each(payload, '$.stops') AS stop
                 WHERE instr(lower(json_extract(stop.value, '$.station')), lower(?)) > 0)
      OR EXISTS (SELECT 1 FROM json_each(payload, '$.stationTimings') AS timing
                 WHERE instr(lower(json_extract(timing.value, '$.station')), lower(?)) > 0))`);
    values.push(query, query, query);
  }
  if (date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { today, items: [], more: false };
    terms.push(`? >= first_date AND
      (json_extract(payload, '$.effectiveFrom') = 1 OR
       (json_extract(payload, '$.rangeEnd') IS NOT NULL AND ? <= last_date) OR
       EXISTS (SELECT 1 FROM json_each(payload, '$.dates') WHERE value = ?))`);
    values.push(date, date, date);
  }
  if (status) {
    terms.push("status = ?");
    values.push(status);
  }
  const scopeFilter = !id && scope === "archive" ? "WHERE archived = 1"
    : !id && scope === "active" ? "WHERE archived = 0" : "";
  const offset = Math.max(0, Math.min(100000, Number.parseInt(params.get("offset") || "0", 10) || 0));
  const dayOrder = "past, established, CASE WHEN NOT past THEN journeyDate END ASC, journeyDate DESC";
  const args = [date || today, today, ...values];
  // Sort before pagination. A list can skip days, while a window remains active throughout.
  const matchingRows = `
    WITH reference(day, today) AS (VALUES (?, ?)), matches AS (
      SELECT id, payload, published, source,
        last_date < today AND coalesce(json_extract(payload, '$.effectiveFrom'), 0) <> 1 AS archived,
        last_date < day AND coalesce(json_extract(payload, '$.effectiveFrom'), 0) <> 1 AS past,
        first_date < day AND coalesce(json_extract(payload, '$.effectiveFrom'), 0) = 1 AS established,
        CASE
          WHEN first_date >= day THEN first_date
          WHEN json_extract(payload, '$.effectiveFrom') = 1 THEN day
          WHEN last_date < day THEN last_date
          WHEN json_extract(payload, '$.rangeEnd') IS NOT NULL THEN day
          ELSE (SELECT min(value) FROM json_each(payload, '$.dates') WHERE value >= day)
        END AS journeyDate
      FROM notices, reference WHERE ${terms.join(" AND ")}
    ), scoped AS (
      SELECT *, CASE WHEN established THEN 'ongoing' ELSE journeyDate END AS groupKey
      FROM matches ${scopeFilter}
    )
  `;

  if (grouped) {
    // Rank by date before applying either limit so a busy day cannot crowd out later days.
    const { results } = await db.prepare(`${matchingRows}, ranked AS (
      SELECT *,
        dense_rank() OVER (ORDER BY ${dayOrder}) AS groupRank,
        row_number() OVER (PARTITION BY groupKey ORDER BY published DESC, id DESC) AS position,
        count(*) OVER (PARTITION BY groupKey) AS groupSize
      FROM scoped
    )
    SELECT * FROM ranked WHERE groupRank > ? AND groupRank <= ? AND position <= ?
    ORDER BY groupRank, position
    `).bind(...args, offset, offset + daysPerPage + 1, noticesPerDay)
      .all<Row & { groupKey: string; groupRank: number; position: number; groupSize: number }>();
    const visible = results.filter(row => row.groupRank <= offset + daysPerPage);
    return {
      today,
      items: visible.map(publishedNotice),
      groups: visible.filter(row => row.position === 1).map(row => ({
        key: row.groupKey, more: row.groupSize > noticesPerDay,
      })),
      more: visible.length < results.length,
    };
  }

  const before = params.get("before");
  const beforeId = params.get("beforeId");
  const cursor = group && before && beforeId ? [before, beforeId] : [];
  const where = group ? "WHERE groupKey = ?" + (cursor.length ? " AND (published, id) < (?, ?)" : "") : "";
  const { results } = await db.prepare(`${matchingRows}
    SELECT id, payload, published, source, journeyDate, archived FROM scoped
    ${where}
    ORDER BY ${dayOrder}, published DESC, id DESC LIMIT ? OFFSET ?
  `).bind(...args, ...(group ? [group, ...cursor] : []), noticesPerPage + 1, group ? 0 : offset).all<Row>();
  return { today, items: results.slice(0, noticesPerPage).map(publishedNotice), more: results.length > noticesPerPage };
}

export default {
  async scheduled(controller, env) {
    if (controller.cron === "* * * * *") await syncDiscordInbox(env);
    else await syncReleases(env, controller.scheduledTime);
  },

  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/api/discord" && request.method === "POST") {
      return discord(request, env, ctx);
    }
    if (url.pathname === "/api/schedule" && request.method === "GET") {
      const result = await scheduleFor(url.searchParams.get("q")?.trim() ?? "");
      return Response.json(result, { headers: {
        "Cache-Control": "unavailable" in result ? "no-store" : "public, max-age=900",
        "X-Robots-Tag": "noindex",
      } });
    }
    if (url.pathname === "/api/notices" && request.method === "GET") {
      const feed = await getNotices(env.DB, url.searchParams);
      return Response.json(feed, { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } });
    }
    if (request.method === "GET" || request.method === "HEAD") {
      if (url.pathname === "/terms" || url.pathname === "/terms/") {
        return termsPage(await env.ASSETS.fetch(new URL("/", url).href));
      }
      if (url.pathname === "/sitemap.xml") return sitemap(env.DB);
      const match = /^\/notices\/([a-z0-9-]{1,80})\/?$/i.exec(url.pathname);
      if (match) {
        const { items } = await getNotices(env.DB, new URLSearchParams({ id: match[1] }));
        const template = await env.ASSETS.fetch(new URL("/", url).href);
        return noticePage(template, items[0]);
      }
    }
    return new Response("Page not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
