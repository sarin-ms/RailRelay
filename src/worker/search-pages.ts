import type { PublishedNotice } from "../shared/notice.ts";
import { journeys, noticePath, siteOrigin } from "../shared/site.ts";
import { escapeHtml, renderStationTimings, renderTimetable } from "../shared/timetable.ts";

function noticeContent(item: PublishedNotice) {
  const fields = [
    [item.rangeEnd ? "Journey window" : "Journey start dates", journeys(item, true)],
    ["Arrival", item.arrival],
    ["Terminates at", item.terminatesAt],
    ["Reason", item.reason],
    ["Via", item.via],
    ["Skipped stops", item.skipped],
  ].map(([label, value]) => value ? "<dt>" + label + "</dt><dd>" + escapeHtml(value) + "</dd>" : "").join("");
  const source = new URL(item.source);
  return '<article class="notice-page"><a href="/">← All train updates</a><header class="notice-page-header">' +
    '<p>' + escapeHtml(item.status) + " · Train " + escapeHtml(item.number) + '</p>' +
    '<h1>' + escapeHtml(item.name) + '</h1><p>' + escapeHtml(item.from + " → " + item.to) + '</p>' +
    '<p><strong>' + escapeHtml(item.change) + '</strong> · ' + escapeHtml(item.impact) + '</p></header>' +
    '<dl>' + fields + '</dl>' +
    (item.stationTimings?.length ? renderStationTimings(item.stationTimings) : "") +
    (item.stops?.length ? renderTimetable(item.stops) : "") +
    '<a href="' + escapeHtml(source.href) + '" rel="noopener" target="_blank">' +
    (source.hostname.endsWith(".indianrailways.gov.in") ? "Railway bulletin" : "Community source") +
    '</a></article>';
}

export function noticePage(template: Response, item?: PublishedNotice) {
  const title = item ? item.number + " " + item.name + " · " + item.status + " | RailRelay"
    : "Train notice unavailable | RailRelay";
  const description = item ? item.status + " for train " + item.number + " from " + item.from + " to " + item.to +
    ". " + item.change + " · " + item.impact + ". View the affected journey dates" +
    (item.stops?.length || item.stationTimings?.length ? " and stop timings." : ".") : "Return to RailRelay for current train notices.";
  const canonical = item ? siteOrigin + noticePath(item.id) : siteOrigin + "/";
  const content = item ? noticeContent(item) :
    '<section class="notice-page"><h1>Train notice unavailable</h1><a href="/">All train updates</a></section>';
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (!item || item.sample) headers.set("X-Robots-Tag", "noindex");

  return new HTMLRewriter()
    .on("title", { element: element => { element.setInnerContent(title); } })
    .on('meta[name="description"], meta[property="og:description"]', {
      element: element => { element.setAttribute("content", description); },
    })
    .on('meta[property="og:title"]', { element: element => { element.setAttribute("content", title); } })
    .on('meta[property="og:url"]', { element: element => { element.setAttribute("content", canonical); } })
    .on('link[rel="canonical"]', { element: element => { element.setAttribute("href", canonical); } })
    .on("#site-data", { element: element => { element.remove(); } })
    .on("main .hero", { element: element => { element.replace(content, { html: true }); } })
    .on("main .board", { element: element => { element.remove(); } })
    .transform(new Response(template.body, { status: item ? 200 : 404, headers }));
}

export async function sitemap(db: D1Database) {
  const { results } = await db.prepare(`
    SELECT id FROM notices
    WHERE withdrawn IS NULL AND coalesce(json_extract(payload, '$.sample'), 0) = 0
    ORDER BY published DESC LIMIT 10000
  `).all<{ id: string }>();
  const urls = [siteOrigin + "/", ...results.map(row => siteOrigin + noticePath(row.id))];
  const entries = urls.map(url => "<url><loc>" + escapeHtml(url) + "</loc></url>").join("");
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + '</urlset>', {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
