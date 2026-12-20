import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

test("scheduled sync retries failed downloads and checks each published release once", async t => {
  const counts = new Map();
  const bundle = await readFile(".cloudflare/output/v1/workers/default/bundle/index.js", "utf8");
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: [
      { type: "ESModule", path: "harness.mjs", contents:
        'import app from "./app.mjs"; export default { async fetch(req,env,ctx) {' +
        'if(new URL(req.url).pathname !== "/sync") return app.fetch(req,env,ctx);' +
        'await app.scheduled({scheduledTime:Date.parse("2026-12-17T19:00:00Z")},env,ctx);return new Response("ok");}}' },
      { type: "ESModule", path: "app.mjs", contents: bundle },
    ],
    compatibilityDate: "2026-12-14",
    d1Databases: ["DB"],
    bindings: { RAILWAY_SOURCE_TOKEN: "railway-source-test" },
    outboundService: async request => {
      const url = new URL(request.url);
      assert.equal(url.origin, "https://rail-relay-tau.vercel.app");
      assert.equal(url.pathname, "/api/railway-source");
      assert.equal(request.headers.get("Authorization"), "Bearer railway-source-test");
      const id = url.searchParams.get("id");
      counts.set(id, (counts.get(id) ?? 0) + 1);
      const html = body => new Response(body, { headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (id === "archive") return html(["1234", "1235", "1236", "1235", "56"].map(key =>
        '<a href="/documents/press-release/preview/' + key + '">View</a>').join(""));
      if (id === "1234" && counts.get(id) === 1) return new Response("", { status: 503 });
      const date = id === "1235" ? "31.10.2026" : "18.12.2026";
      return html('<div class="content"><p>Southern Railway&nbsp;Press Release</p><p>No.10/2026-27 ' + date + '</p>' +
        (id === "1236" ? "<p>Workshop innovation award</p>" :
          "<p>Train No. <b>01234</b> A – B Express scheduled to leave A Jn at 20.00 hrs on 23rd December, 2026 will be fully cancelled.</p>") +
        "</div>");
    },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  for (const name of ["0001_notices", "0002_railway_imports"]) {
    const sql = await readFile("migrations/" + name + ".sql", "utf8");
    for (const part of sql.split(";").filter(s => s.trim())) await db.prepare(part).run();
  }
  const request = path => runtime.dispatchFetch("https://railrelay.test" + path);
  for (let i = 0; i < 3; i++) assert.equal(await (await request("/sync")).text(), "ok");
  assert.equal(counts.get("1234"), 2);
  assert.equal(counts.get("1236"), 1);
  assert.equal(counts.get("1235"), 1);
  assert.equal(counts.has("56"), false);
  const { items } = await (await request("/api/notices")).json();
  assert.equal(items.length, 1);
  assert.equal(items[0].number, "01234");
  assert.equal(items[0].source, "https://sr.indianrailways.gov.in/documents/press-release/preview/1234");
  assert.equal(items[0].status, "Cancelled");
  assert.deepEqual(items[0].dates, ["2026-12-23"]);
});
