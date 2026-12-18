import type { Notice } from "../shared/notice.ts";
import { noticeInsert } from "./publish.ts";

export function releaseUrl(id: string) {
  if (!/^\d{1,16}$/.test(id)) throw new Error("Invalid railway release ID");
  return "https://sr.indianrailways.gov.in/documents/press-release/preview/" + id;
}

// Run all statements for a release in one batch. A failed batch leaves the release eligible for retry.
export function railwayStatements(releaseId: string, issued: string, notices: Notice[], review: boolean) {
  const source = releaseUrl(releaseId);
  const prefix = "sr-" + releaseId + "-";
  const statements = notices.map(item => {
    const status = item.status.toLowerCase().replaceAll(" ", "-");
    const stop = item.addedStops?.[0]?.station.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 20);
    const id = prefix + item.number + "-" + item.dates[0] + "-" + status + (stop ? "-" + stop : "");
    return noticeInsert(item, id, source, "automatic");
  });

  // Count rows actually attributed to this release, including a previous successful run.
  // An overlap with another release or a contributor's submission needs review.
  statements.push({
    sql: `
      INSERT INTO railway_imports (id, issued, outcome, notice_count, checked_at)
      SELECT ?1, ?2,
        CASE WHEN ?3 OR count(*) <> ?4 THEN 'review'
             WHEN count(*) = 0 THEN 'no-updates'
             ELSE 'imported' END,
        count(*), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      FROM notices WHERE id GLOB ?5 AND withdrawn IS NULL
      ON CONFLICT(id) DO UPDATE SET issued = excluded.issued, outcome = excluded.outcome,
        notice_count = excluded.notice_count, checked_at = excluded.checked_at
    `,
    args: [releaseId, issued, review ? 1 : 0, notices.length, prefix + "*"],
  });
  return statements;
}
