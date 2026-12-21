import type { PublishedNotice } from "../shared/notice.ts";
import { noticePath, siteOrigin } from "../shared/site.ts";
import { renderJourneyField } from "../shared/journey-field.ts";
import { escapeHtml, renderStationTimings, renderTimetable } from "../shared/timetable.ts";

function noticeContent(item: PublishedNotice) {
  const fields = [
    ["Arrival", item.arrival],
    ["Terminates at", item.terminatesAt],
    ["Reason", item.reason],
    ["Via", item.via],
    ["Skipped stops", item.skipped],
  ].map(([label, value]) => value ? "<dt>" + label + "</dt><dd>" + escapeHtml(value) + "</dd>" : "").join("");
  const source = new URL(item.source);
  const back = item.archived ? '<a href="/?view=archive">← Archived updates</a>' : '<a href="/">← All train updates</a>';
  return '<article class="notice-page">' + back + '<header class="notice-page-header">' +
    '<p>' + escapeHtml(item.status) + " · Train " + escapeHtml(item.number) + (item.archived ? " · Archived" : "") + '</p>' +
    '<h1>' + escapeHtml(item.name) + '</h1><p>' + escapeHtml(item.from + " → " + item.to) + '</p>' +
    '<p><strong>' + escapeHtml(item.change) + '</strong> · ' + escapeHtml(item.impact) + '</p></header>' +
    (item.sample ? "" : '<button type="button" class="action" data-live-train="' + escapeHtml(item.number) +
      '" data-live-day="' + escapeHtml(item.journeyDate) + '" aria-haspopup="dialog">Live train status</button>') +
    '<dl>' + renderJourneyField(item) + fields + '</dl>' +
    (item.stationTimings?.length ? renderStationTimings(item.stationTimings) : "") +
    (item.addedStops?.length ? renderTimetable(item.addedStops, true) : "") +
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
  return page(template, { title, description, canonical, content, missing: !item, noindex: !item || item.sample });
}

export function termsPage(template: Response) {
  return page(template, {
    title: "Terms and Conditions | RailRelay",
    description: "How to use RailRelay community notices, journey dates, and regular train timetables.",
    canonical: siteOrigin + "/terms",
    content: `<article class="notice-page terms">
      <a href="/">← All train updates</a>
      <header class="notice-page-header"><h1>Terms and Conditions</h1><p>Updated 16 December 2026</p></header>
      <section><h2>Using RailRelay</h2><p>RailRelay is an independent community bulletin for passengers.
        It has no affiliation with Indian Railways, Southern Railway, CRIS or IRCTC.
        We don’t sell tickets, manage reservations or issue refunds.</p></section>
      <section><h2>Before you travel</h2><p>We collect and automatically interpret notices from contributors.
        Cloudflare Workers AI may process submitted bulletins to extract journey details.
        Posts may be incomplete, delayed or corrected later. “No new updates” means RailRelay has no matching notice.
        A train could still be delayed, diverted or cancelled. Confirm your journey with
        <a href="https://enquiry.indianrail.gov.in/ntes/">NTES</a> or station staff before travelling.</p>
        <p>Times are in Indian Standard Time. The journey date is the date the train starts from its origin.
        Expired notices are available in the archive.
        A notice covering a date range may apply to only some trips in that window.</p></section>
      <section><h2>Timetables and search</h2><p>Regular timetables describe planned stops.
        They can differ from actual service. When a search needs a timetable lookup,
        we send the train number or name to <a href="https://railgridindia.vercel.app/">RailGrid India</a>.
        Its timetable data includes the <a href="https://erail.in/">eRail</a> schedule index.
        Keep personal information, ticket numbers and PNRs out of searches and submissions.</p></section>
      <section><h2>Live train status</h2><p>When you check live status, your browser sends the train number and
        journey start date to <a href="https://loko.devh.in/terms">Loko</a>. Its reports can arrive after the train has moved.
        Nearby trains uses public movement reports to show possible traffic on the same section.
        Weekday history requests recorded arrival delays for the train and station.
        A railway bulletin explains a published service change. For the cause of a stop during your journey, ask train or station staff.</p></section>
      <section><h2>Contributing notices</h2><p>Only share information you have permission to publish.
        Include the affected journeys and source where possible. By submitting a notice you allow RailRelay
        to format, display, correct and remove it. Please don’t submit misleading information or interfere with the service.</p></section>
      <section><h2>Corrections</h2><p>If you spot a mistake, share the notice link and a public railway bulletin
        with the original contributor.
        Leave out any personal details. Changes to these terms will appear here with an updated date.</p></section>
    </article>`,
  });
}

function page(template: Response, options: {
  title: string; description: string; canonical: string; content: string; missing?: boolean; noindex?: boolean;
}) {
  const { title, description, canonical, content, missing, noindex } = options;
  const headers = new Headers({
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
  });
  if (noindex) headers.set("X-Robots-Tag", "noindex");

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
    .transform(new Response(template.body, { status: missing ? 404 : 200, headers }));
}

export async function sitemap(db: D1Database) {
  const { results } = await db.prepare(`
    SELECT id FROM notices
    WHERE withdrawn IS NULL AND coalesce(json_extract(payload, '$.sample'), 0) = 0
    ORDER BY published DESC LIMIT 10000
  `).all<{ id: string }>();
  const urls = [siteOrigin + "/", siteOrigin + "/terms", ...results.map(row => siteOrigin + noticePath(row.id))];
  const entries = urls.map(url => "<url><loc>" + escapeHtml(url) + "</loc></url>").join("");
  return new Response('<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + entries + '</urlset>', {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" },
  });
}
