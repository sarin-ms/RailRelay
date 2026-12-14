import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare, Response, convertV4MiniflareOptions } from "miniflare";

const text = `Train No. 12218 - Chandigarh - Thiruvananthapuram North Kerala Sampark Kranti SF Express
Journey commencing on December 9, 16, 23 & 30, 2026 and January 6, 2027.
Will be delayed enroute by 30 minutes.`;
const sample = `Train No. 06081 - Kochi - Mumbai Express Special
Journey dates: 16th & 23rd December 2026
Departure: Kochi at 2:15 PM`;
const origin = "https://railrelay.test";

test("signed Discord events publish, deduplicate, query and withdraw notices", async t => {
  const keys = generateKeyPairSync("ed25519");
  const publicKey = keys.publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
  const replies = new Map();
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: ".cloudflare/output/v1/workers/default/bundle/index.js",
    compatibilityDate: "2026-12-14",
    d1Databases: ["DB"],
    bindings: {
      DISCORD_PUBLIC_KEY: publicKey,
      DISCORD_GUILD_ID: "400",
      DISCORD_CONTRIBUTORS: "500, 501",
    },
    outboundService: async request => {
      if (new URL(request.url).origin === "https://cdn.discordapp.com") return new Response(sample);
      const data = await request.json();
      const token = new URL(request.url).pathname.split("/").at(-3);
      replies.get(token)?.(data.content);
      return new Response("{}");
    },
  }));
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database("DB");
  const sql = await readFile("migrations/0001_notices.sql", "utf8");
  for (const statement of sql.split(";").filter(s => s.trim())) await db.prepare(statement).run();

  const event = {
    type: 2, id: "100", application_id: "200", guild_id: "400", member: { user: { id: "500" } },
    data: { name: "notice" },
  };
  async function send(input, valid = true) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify(input);
    const signature = sign(null, Buffer.from(timestamp + body), keys.privateKey).toString("hex");
    return runtime.dispatchFetch(origin + "/api/discord", {
      method: "POST", body,
      headers: {
        "Content-Type": "application/json",
        "X-Signature-Timestamp": timestamp,
        "X-Signature-Ed25519": valid ? signature : "0".repeat(128),
      },
    });
  }
  async function submit(id, data, type = 5) {
    const reply = new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Missing Discord acknowledgement")), 5000);
      replies.set(id, content => { clearTimeout(timeout); resolve(content); });
    });
    const response = await send({ ...event, type, data, id, token: id });
    assert.equal((await response.json()).type, 5);
    return reply;
  }
  function modal(value) {
    return { custom_id: "railrelay-notice", components: [
      { component: { custom_id: "notice", value } },
      { component: { custom_id: "source", value: "" } },
    ] };
  }
  async function feed(params = "") {
    const response = await runtime.dispatchFetch(origin + "/api/notices?" + params);
    return (await response.json()).items;
  }
  assert.equal((await send(event, false)).status, 401);
  assert.deepEqual(await (await send({ type: 1 })).json(), { type: 1 });
  assert.equal((await (await send(event)).json()).type, 9);
  const denied = await (await send({ ...event, guild_id: "other" })).json();
  assert.equal(denied.type, 4);
  assert.equal(denied.data.flags, 64);
  assert.match(await submit("101", modal(text)), /1 published/);
  assert.equal((await feed("date=2027-01-06&q=12218"))[0].change, "+30 min");
  assert.equal((await feed("date=2026-12-22")).length, 0);
  assert.match(await submit("101", modal(text)), /Already published/);
  assert.match(await submit("102", modal(text)), /Already published/);
  assert.match(await submit("103", modal(text.replace("30 minutes", "60 minutes"))), /conflicting/);
  assert.equal((await feed()).length, 1);
  assert.match(await submit("104", {
    name: "notice", options: [{ name: "file", value: "11" }],
    resolved: { attachments: { "11": { filename: "notice.txt", size: sample.length, url: "https://cdn.discordapp.com/example.txt" } } },
  }, 2), /1 published/);
  assert.equal((await feed("q=06081"))[0].number, "06081");
  assert.match(await submit("105", { name: "withdraw", options: [{ name: "id", value: "101-0" }] }, 2), /withdrawn/);
  assert.equal((await feed("id=101-0")).length, 0);
  assert.match(await submit("101", modal(text)), /withdrawn/);
  assert.match(await submit("106", modal(text.replace("30 minutes", "60 minutes"))), /1 published/);
  assert.equal((await feed("q=12218"))[0].change, "+60 min");
});
