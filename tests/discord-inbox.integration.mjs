import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

const channel = "1582407324511895718";
const messagesPath = "/api/v10/channels/" + channel + "/messages";
const id = number => "20000000000000000" + number;

test("the channel imports authorized new posts and sends the JSON reply once", async t => {
  const raw = await readFile("tests/fixtures/kerala-reschedule.txt", "utf8");
  const fileText = "Train No. 06080 – A – B Express\nJourney date: 23 December 2026\nFully cancelled.";
  const inbound = (sequence, content, author = { id: "500" }) => ({
    id: id(sequence), channel_id: channel, type: 0, content, author, attachments: [],
  });
  const entries = [inbound(1, raw)];
  const replies = new Map();
  const attempts = [];
  let failed = false;
  const bundle = await readFile(".cloudflare/output/v1/workers/default/bundle/index.js", "utf8");
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: [
      { type: "ESModule", path: "harness.mjs", contents:
        'import app from "./app.mjs"; export default { async fetch(req,env,ctx) {' +
        'if(new URL(req.url).pathname !== "/sync") return app.fetch(req,env,ctx);' +
        'await app.scheduled({cron:"* * * * *",scheduledTime:Date.now()},env,ctx);return new Response("ok");}}' },
      { type: "ESModule", path: "app.mjs", contents: bundle },
    ],
    compatibilityDate: "2026-12-14",
    d1Databases: ["DB"],
    bindings: { DISCORD_BOT_TOKEN: "inbox-test", DISCORD_CONTRIBUTORS: "500, 501" },
    outboundService: async request => {
      const url = new URL(request.url);
      if (url.hostname === "cdn.discordapp.com" && url.pathname === "/notice.txt") return new Response(fileText);
      assert.equal(url.origin, "https://discord.com");
      assert.equal(url.pathname, messagesPath);
      assert.equal(request.headers.get("Authorization"), "Bot inbox-test");
      if (request.method === "GET") {
        const cursor = url.searchParams.get("after") ?? "0";
        return Response.json(entries.filter(item => BigInt(item.id) > BigInt(cursor))
          .slice(0, Number(url.searchParams.get("limit"))).reverse());
      }
      assert.equal(request.method, "POST");
      const form = await request.formData();
      const payload = JSON.parse(form.get("payload_json"));
      const reference = payload.message_reference.message_id;
      assert.equal(payload.nonce, reference);
      assert.equal(payload.enforce_nonce, true);
      assert.equal(payload.allowed_mentions.replied_user, false);
      assert.deepEqual(payload.attachments, [{ id: 0, filename: "railrelay-notice.json" }]);
      const exportFile = form.get("files[0]");
      assert.equal(exportFile.name, "railrelay-notice.json");
      attempts.push(reference);
      if (reference === id(4) && !failed) {
        failed = true;
        return new Response("", { status: 503 });
      }
      replies.set(reference, JSON.parse(await exportFile.text()));
      return Response.json({ id: id(9) });
    },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  for (const file of ["0001_notices.sql", "0003_discord_inbox.sql"]) {
    const sql = await readFile("migrations/" + file, "utf8");
    for (const statement of sql.split(";").filter(part => part.trim())) await db.prepare(statement).run();
  }
  const request = path => runtime.dispatchFetch("https://railrelay.test" + path);
  assert.equal((await request("/sync")).status, 200);
  assert.equal(replies.size, 0);

  entries.push(inbound(2, raw, { id: "999" }), inbound(3, raw, { id: "500", bot: true }),
    inbound(4, raw), inbound(5, "A note that needs review"), {
      ...inbound(6, ""), attachments: [{ filename: "notice.txt", size: fileText.length, url: "https://cdn.discordapp.com/notice.txt" }],
    });
  assert.equal((await request("/sync")).status, 500);
  assert.equal((await request("/sync")).status, 200);
  assert.equal((await request("/sync")).status, 200);
  assert.deepEqual(attempts, [id(4), id(4), id(5), id(6)]);
  assert.deepEqual([...replies.keys()], [id(4), id(5), id(6)]);
  assert.equal(replies.get(id(4)).text, raw);
  assert.equal(replies.get(id(4)).notices[0].change, "20:10 → 23:00");
  assert.deepEqual(replies.get(id(5)).notices, []);
  assert.equal(replies.get(id(5)).text, "A note that needs review");
  assert.ok(replies.get(id(5)).errors.length);
  assert.equal(replies.get(id(6)).text, fileText);
  const { items } = await (await request("/api/notices")).json();
  assert.deepEqual(items.map(item => item.number).sort(), ["06080", "12626"]);
  assert.equal(items.find(item => item.number === "12626").id, id(4) + "-0");
});
