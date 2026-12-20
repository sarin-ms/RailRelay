import { logChanges, type NoticeEvent } from "./log.ts";
import { archiveUrl, readDocument, releaseIds } from "./railway-html.ts";
import { issueDate, parseRelease } from "./railway-press.ts";
import { railwayStatements, releaseUrl } from "./railway-store.ts";
import { siteOrigin } from "../shared/site.ts";

async function download(id: string, token?: string) {
  // Cron invocations can run far from the railway host. The production relay fetches from Mumbai.
  const url = token ? new URL("/api/railway-source", siteOrigin) : id === "archive" ? archiveUrl : releaseUrl(id);
  const headers = new Headers({ Accept: "text/html" });
  if (url instanceof URL && token) {
    url.searchParams.set("id", id);
    headers.set("Authorization", "Bearer " + token);
  }
  const response = await fetch(url, {
    headers,
    redirect: "manual",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) {
    throw new Error("Unexpected response from Southern Railway (" + response.status + ")");
  }
  return response;
}

// The archive has pinned entries. Compare every listed ID with the ledger, including gaps.
export async function syncReleases(env: Env, now: number) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(now);
  const ids = await releaseIds(await download("archive", env.RAILWAY_SOURCE_TOKEN));
  const { results } = await env.DB.prepare("SELECT id FROM railway_imports").all<{ id: string }>();
  const known = new Set(results.map(row => row.id));
  const events: NoticeEvent[] = [];
  // 1109 is the first release dated 1 Nov 2026. Verify the issue date separately.
  const pending = ids.filter(id => Number(id) >= 1109 && !known.has(id));
  for (const id of pending.slice(0, 3)) {
    try {
      const document = await readDocument(await download(id, env.RAILWAY_SOURCE_TOKEN));
      if (!document.paragraphs.length && !document.rows.length) throw new Error("Missing release content");
      const issued = issueDate(document.paragraphs);
      if (issued && issued > today) continue;
      const release = parseRelease(document, today);
      const notices = release?.notices ?? [];
      const statements = railwayStatements(id, issued ?? "", notices, !issued || !!release?.review);
      const writes = await env.DB.batch(statements.map(({ sql, args }) => env.DB.prepare(sql).bind(...args)));
      notices.forEach((item, i) => {
        if (writes[i].meta.changes) events.push({ action: "Published", item, id: String(statements[i].args[7]) });
      });
    } catch (error) {
      // No ledger entry on transport or database failure. Retry on the next run.
      console.error("Southern Railway release failed", id, String(error));
    }
  }
  console.log("Southern Railway sync", { pending: pending.length, published: events.length });
  await logChanges(env, events);
}
