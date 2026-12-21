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
  const logs = [];
  let limited = true;
  let timetableAttempts = 0;
  const replies = new Map();
  const exports = new Map();
  let releaseDownload;
  const slowDownload = new Promise(resolve => { releaseDownload = resolve; });
  let followupAttempts = 0;
  const runtime = new Miniflare(convertV4MiniflareOptions({
    cf: false,
    modules: true,
    scriptPath: ".cloudflare/output/v1/workers/default/bundle/index.js",
    compatibilityDate: "2026-12-14",
    d1Databases: ["DB"],
    assets: {
      directory: ".cloudflare/output/v1/workers/default/assets",
      binding: "ASSETS",
      routerConfig: { has_user_worker: true },
      run_worker_first: ["/api/*", "/notices/*", "/terms", "/terms/", "/sitemap.xml"],
    },
    bindings: {
      DISCORD_PUBLIC_KEY: publicKey,
      DISCORD_GUILD_ID: "400",
      DISCORD_CONTRIBUTORS: "500, 501",
      DISCORD_BOT_TOKEN: "test-only-token",
      DISCORD_LOG_CHANNEL_ID: "123456789012345678",
    },
    outboundService: async request => {
      const url = new URL(request.url);
      if (url.origin === "https://railgridindia.vercel.app") {
        const train = { train_number: "12345", train_status: "ACTIVE", service_type: "REGULAR",
          origin_name: "Origin", destination_name: "Destination", origin_code: "A", destination_code: "B",
          operating_days: ["Monday", "Saturday"] };
        if (url.pathname.endsWith("/search")) return Response.json({ data: [train] });
        if (url.pathname.includes("77777")) return new Response("", { status: 503 });
        if (url.pathname.includes("99999")) return new Response("", { status: 404 });
        if (!url.pathname.endsWith("/route")) return Response.json({ data: train });
        if (url.pathname.endsWith("/12345/route") && ++timetableAttempts === 1) {
          return new Response("", { status: 503 });
        }
        return Response.json({ data: { ...train, stop_count: 2, stops: [
          { station_name: "Origin", station_code: "A", departure_time: "23:50", day_offset: 0 },
          { station_name: "Destination", station_code: "B", arrival_time: "00:55", day_offset: 1 },
        ] } });
      }
      if (url.origin === "https://cdn.discordapp.com") {
        await slowDownload;
        return new Response(sample);
      }
      if (url.pathname === "/api/v10/channels/123456789012345678/messages") {
        const data = await request.json();
        assert.equal(request.method, "POST");
        assert.equal(request.headers.get("authorization"), "Bot test-only-token");
        assert.deepEqual(data.allowed_mentions.parse, []);
        assert.equal(data.content, undefined);
        assert.ok(data.embeds.length >= 1 && data.embeds.length <= 10);
        const length = data.embeds.reduce((sum, embed) => sum + embed.title.length + embed.author.name.length +
          (embed.description?.length ?? 0) + embed.fields.reduce((size, field) => size + field.name.length + field.value.length, 0), 0);
        assert.ok(length <= 6000);
        if (limited) {
          limited = false;
          return Response.json({ retry_after: 0.01 }, { status: 429 });
        }
        logs.push(...data.embeds);
        return Response.json({});
      }
      const token = url.pathname.split("/").at(-3);
      assert.equal(request.method, "PATCH");
      if (token === "104" && ++followupAttempts === 1) {
        return Response.json({ code: 10008 }, { status: 404 });
      }
      const form = await request.formData();
      const data = JSON.parse(form.get("payload_json"));
      const file = form.get("files[0]");
      assert.deepEqual(data.allowed_mentions.parse, []);
      assert.deepEqual(data.attachments, [{ id: 0, filename: "railrelay-notice.json" }]);
      assert.equal(file.name, "railrelay-notice.json");
      assert.equal(file.type, "application/json");
      exports.set(token, JSON.parse(await file.text()));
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
  function deferredReplyFor(id) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Missing deferred Discord reply for " + id)), 5000);
      replies.set(id, content => { clearTimeout(timeout); replies.delete(id); resolve(content); });
    });
  }
  async function submit(id, data, type = 5) {
    const deferredReply = type === 5 ? deferredReplyFor(id) : undefined;
    const response = await send({ ...event, type, data, id, token: id });
    const reply = await response.json();
    assert.equal(reply.type, type === 5 ? 5 : 4);
    assert.equal(reply.data.flags, 64);
    return deferredReply ?? reply.data.content;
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
  const schedule = async q => (await runtime.dispatchFetch(origin + "/api/schedule?q=" + q)).json();
  const timetable = (await schedule("12345")).schedule;
  assert.ok(timetable, "No timetable in test response");
  assert.equal(timetableAttempts, 2);
  assert.deepEqual(timetable.stops[1].arrival, { time: "00:55", day: 2 });
  assert.deepEqual(timetable.days, ["Monday", "Saturday"]);
  assert.equal((await schedule("Express")).choices[0].number, "12345");
  assert.deepEqual(await schedule("99999"), { choices: [] });
  assert.deepEqual(await schedule("77777"), { unavailable: true });
  assert.deepEqual(await schedule("56789"), { unavailable: true });
  assert.equal((await send(event, false)).status, 401);
  assert.deepEqual(await (await send({ type: 1 })).json(), { type: 1 });
  assert.equal((await (await send(event)).json()).type, 9);
  const denied = await (await send({ ...event, guild_id: "other" })).json();
  assert.equal(denied.type, 4);
  assert.equal(denied.data.flags, 64);
  assert.match(await submit("107", modal("Unexpected notice layout")), /Include a five-digit train number/);
  assert.equal(exports.get("107").text, "Unexpected notice layout");
  assert.deepEqual(exports.get("107").notices, []);
  assert.match(exports.get("107").errors[0], /five-digit train number/);
  assert.match(await submit("101", modal(text)), /1 published/);
  assert.equal(followupAttempts, 0);
  assert.equal((await feed("date=2027-01-06&q=12218"))[0].change, "+30 min");
  assert.equal((await feed("date=2026-12-22")).length, 0);
  assert.match(await submit("101", modal(text)), /Already published/);
  assert.match(await submit("102", modal(text)), /Already published/);
  assert.match(await submit("103", modal(text.replace("30 minutes", "60 minutes"))), /conflicting/);
  assert.equal((await feed()).length, 1);
  const deferred = await send({ ...event, id: "104", token: "104", data: {
    name: "notice", options: [{ name: "file", value: "11" }],
    resolved: { attachments: { "11": { filename: "notice.txt", size: sample.length, url: "https://cdn.discordapp.com/example.txt" } } },
  } });
  assert.deepEqual(await deferred.json(), { type: 5, data: { flags: 64 } });
  const deferredReply = deferredReplyFor("104");
  releaseDownload();
  assert.match(await deferredReply, /1 published/);
  assert.equal(followupAttempts, 2);
  assert.equal(exports.get("104").text, sample);
  assert.equal((await feed("q=06081"))[0].number, "06081");
  assert.match(await submit("105", { name: "withdraw", options: [{ name: "id", value: "101-0" }] }, 2), /withdrawn/);
  assert.equal((await feed("id=101-0")).length, 0);
  assert.match(await submit("101", modal(text)), /withdrawn/);
  assert.match(await submit("106", modal(text.replace("30 minutes", "60 minutes"))), /1 published/);
  assert.equal((await feed("q=12218"))[0].change, "+60 min");

  const sabarimala = await readFile(new URL("./fixtures/sabarimala-special.txt", import.meta.url), "utf8");
  assert.ok(sabarimala.length <= 4000);
  const original = sabarimala.split("━━━━━━━━━━━━━━")[0];
  assert.match(await submit("108", modal(original)), /2 published/);
  assert.match(await submit("109", modal(sabarimala)), /0 published, 2 updated/);
  assert.match(await submit("110", modal(sabarimala)), /Already published/);
  assert.equal((await feed("id=108-0"))[0].stops.length, 26);
  assert.equal((await feed("q=Aluva&date=2027-01-06"))[0].number, "07332");
  const cancellations = await readFile(new URL("./fixtures/palakkad-cancellations.txt", import.meta.url), "utf8");
  assert.match(await submit("111", modal(cancellations)), /5 published/);
  assert.equal((await feed("q=56608&date=2026-12-19"))[0].terminatesAt, "Parli");
  const outbound = await feed("date=2027-01-04&status=Special");
  assert.deepEqual(outbound.map(notice => notice.number), ["07331"]);
  assert.equal(outbound[0].arrival, "21:30 IST · Tuesday");
  assert.equal((await feed("date=2027-01-05&status=Special")).length, 0);
  assert.deepEqual((await feed("date=2027-01-06&status=Special")).map(notice => notice.number), ["07332"]);
  const page = await runtime.dispatchFetch(origin + "/notices/108-1");
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<title>07332 .* RailRelay<\/title>/);
  assert.match(html, /https:\/\/rail-relay-tau\.vercel\.app\/notices\/108-1/);
  assert.match(html, /Arsikere Jn<\/th><td>23:55<\/td><td>00:05<small>Day 2/);
  assert.equal((await runtime.dispatchFetch(origin + "/notices/101-0")).status, 404);
  const sitemap = await (await runtime.dispatchFetch(origin + "/sitemap.xml")).text();
  assert.match(sitemap, /\/notices\/108-0<\/loc>/);
  assert.doesNotMatch(sitemap, /\/notices\/101-0<\/loc>/);
  assert.match(sitemap, /\/terms<\/loc>/);
  const terms = await (await runtime.dispatchFetch(origin + "/terms")).text();
  assert.match(terms, /<h1>Terms and Conditions<\/h1>/);
  assert.match(terms, /rel="canonical" href="https:\/\/rail-relay-tau\.vercel\.app\/terms"/);
  assert.doesNotMatch(terms, /id="feed"/);
  const robots = await (await runtime.dispatchFetch(origin + "/robots.txt")).text();
  assert.match(robots, /Sitemap: https:\/\/rail-relay-tau\.vercel\.app\/sitemap\.xml/);

  const ahmedabad = await readFile(new URL("./fixtures/ahmedabad-timings.txt", import.meta.url), "utf8");
  assert.match(await submit("112", modal(ahmedabad)), /3 published/);
  assert.match(await submit("113", modal(ahmedabad)), /0 published[\s\S]*Already published/);
  const revised = await feed("q=Ahmedabad&date=2027-04-24&status=Rescheduled");
  assert.deepEqual(revised.map(n => n.number).sort(), ["19578", "20910", "20924"]);
  assert.equal((await feed("q=Ahmedabad&date=2027-04-25")).length, 0);
  const originChange = "Train No. 19578 – Jamnagar – Tirunelveli Jn Express\nJourney date: 24 April 2027\nScheduled departure: 8:00 AM\nRevised departure: 8:30 AM";
  assert.match(await submit("114", modal(originChange)), /1 published/);
  assert.equal((await feed("q=19578&date=2027-04-24")).length, 2);
  const timingPage = await runtime.dispatchFetch(origin + "/notices/112-2");
  assert.equal(timingPage.status, 200);
  const timingHtml = await timingPage.text();
  assert.match(timingHtml, /Revised station timings/);
  assert.match(timingHtml, /Ahmedabad Jn<\/th><td>09:05 .*<strong>09:00<\/strong>/);

  const diversion = await readFile(new URL("./fixtures/patna-diversion.txt", import.meta.url), "utf8");
  assert.match(await submit("115", modal(diversion)), /2 published/);
  assert.match(await submit("116", modal(diversion)), /0 published[\s\S]*Already published/);
  assert.deepEqual((await feed("q=Rambagh&status=Diverted")).map(n => n.number), ["22669"]);
  assert.equal((await feed("q=Chheoki&date=2027-01-19")).length, 2);
  assert.equal((await feed("q=Patna&date=2027-03-07")).length, 0);
  const diversionHtml = await (await runtime.dispatchFetch(origin + "/notices/115-1")).text();
  assert.match(diversionHtml, /7 trips in this window/);
  assert.match(diversionHtml, /Varanasi, Gyanpur Road, Prayagraj Jn/);
  assert.doesNotMatch(diversionHtml, /Rambagh|Passengers travelling|Community bulletin/);

  for (let i = 0; i < 80 && !logs.some(log => log.url?.endsWith("/115-1")); i++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  function matchingLog(action, number) {
    return logs.filter(log => log.author.name === "RailRelay · " + action && log.title.startsWith(number + " · "));
  }
  assert.equal(matchingLog("Published", "12218").length, 2);
  assert.equal(matchingLog("Published", "22669").length, 1);
  const [withdrawn] = matchingLog("Withdrawn", "12218");
  const [updated] = matchingLog("Updated", "07331");
  assert.ok(withdrawn && !withdrawn.url);
  assert.ok(updated?.url.endsWith("/108-0"));
  const [diverted] = matchingLog("Published", "22670");
  assert.equal(diverted.url, "https://rail-relay-tau.vercel.app/notices/115-1");
  assert.equal(diverted.fields.find(field => field.name === "Update type").value, "Diverted");
  assert.notEqual(updated.color, withdrawn.color);
  assert.doesNotMatch(JSON.stringify(logs), /Already published|conflicting|Unexpected notice layout|test-only-token/);

  const westCoast = "22638 – Mangaluru Central – Dr MGR Chennai Central West Coast SF Express\n" +
    "Train No. 22638 West Coast SF Express, commencing its journey from Mangaluru Central on 18th December 2026, " +
    "will be delayed enroute by 2 hours and 30 minutes.\nReason: Due to track work.";
  assert.match(await submit("117", modal(westCoast)), /1 published/);
  assert.match(await submit("118", modal(westCoast)), /Already published/);
  const [west] = await feed("q=22638&date=2026-12-18");
  assert.equal(west.change, "+150 min");
  assert.equal(west.reason, "track work.");

  const [reschedule, christmas] = await Promise.all(
    ["inline-reschedule.txt", "christmas-special.txt"].map(name => readFile(new URL("./fixtures/" + name, import.meta.url), "utf8")),
  );
  assert.match(await submit("119", modal(reschedule)), /1 published/);
  assert.equal((await feed("q=22656&date=2026-12-18"))[0].change, "05:00 → 10:00");
  assert.equal((await feed("q=22655&date=2026-12-18")).length, 0);
  const kerala = await readFile(new URL("./fixtures/kerala-reschedule.txt", import.meta.url), "utf8");
  assert.match(await submit("128", modal(kerala)), /1 published/);
  const keralaExport = exports.get("128");
  assert.equal(keralaExport.schemaVersion, 1);
  assert.equal(keralaExport.text, kerala);
  assert.deepEqual(keralaExport.errors, []);
  assert.deepEqual(keralaExport.notices.map(notice => notice.number), ["12626"]);
  const [keralaNotice] = await feed("q=12626&date=2026-12-21");
  assert.equal(keralaNotice.change, "20:10 → 23:00");
  assert.equal(keralaNotice.impact, "Leaves 170 min later");
  assert.equal(keralaNotice.to, "Thiruvananthapuram Central");
  assert.match(keralaNotice.reason, /pairing train - 12625/);
  assert.equal((await feed("q=12625&date=2026-12-21")).length, 0);
  assert.match(await submit("120", modal(christmas)), /2 published/);
  assert.equal((await feed("q=06265&date=2026-12-21"))[0].stops.length, 20);
  assert.equal((await feed("q=06266&date=2026-12-22"))[0].stops.at(-1).arrival.day, 2);
  assert.equal((await feed("q=06265&date=2026-12-18")).length, 0);
  const christmasHtml = await (await runtime.dispatchFetch(origin + "/notices/120-0")).text();
  assert.match(christmasHtml, /Podanur Jn<\/th><td>00:18<small>Day 2/);

  const addedStops = await readFile(new URL("./fixtures/added-stops.txt", import.meta.url), "utf8");
  assert.match(await submit("121", modal(addedStops)), /2 published/);
  assert.match(await submit("122", modal(addedStops)), /Already published/);
  assert.equal((await feed("q=North%20Panakudi&date=2026-12-17")).length, 0);
  const afterDecember = await feed("q=North%20Panakudi&date=2027-01-12");
  assert.deepEqual(afterDecember.map(n => n.number).sort(), ["16729", "16730"]);
  assert.ok(afterDecember.every(n => n.journeyDate === "2027-01-12" && n.effectiveFrom));
  const north = await (await runtime.dispatchFetch(origin + "/notices/121-0")).text();
  assert.match(north, /From 18 Dec 2026/);
  assert.match(north, /North Panakudi<\/th><td>02:34<\/td><td>02:35/);
  const oneDayCancellation = "Train No. 16729 Madurai - Punalur Express\nJourney date: 1 January 2027\nFully cancelled.";
  assert.match(await submit("123", modal(oneDayCancellation)), /1 published/);

  const grouped = await readFile(new URL("./fixtures/grouped-cancellations.txt", import.meta.url), "utf8");
  assert.match(await submit("124", modal(grouped + "\n" + grouped)), /^12 published/);
  assert.match(await submit("125", modal(grouped)), /^0 published[\s\S]*Already published/);
  for (const [number, date] of [["16237", "23"], ["16249", "23"], ["20634", "24"], ["26660", "24"], ["16308", "25"]]) {
    const matches = await feed("q=" + number + "&status=Cancelled");
    assert.equal(matches.length, 1);
    assert.deepEqual(matches[0].dates, ["2027-01-" + date]);
  }

  const passenger = await readFile(new URL("./fixtures/passenger-cancellations.txt", import.meta.url), "utf8");
  assert.match(await submit("126", modal(passenger)), /^16 published/);
  assert.match(await submit("127", modal(passenger)), /^0 published[\s\S]*Already published/);
  const publishedPassenger = await db.prepare(
    "SELECT train, first_date FROM notices WHERE id GLOB '126-*' ORDER BY first_date, train",
  ).all();
  assert.equal(publishedPassenger.results.filter(n => n.first_date === "2027-01-24").length, 15);
  assert.deepEqual(publishedPassenger.results.filter(n => n.first_date === "2027-01-25"), [{ train: "66325", first_date: "2027-01-25" }]);
  assert.equal((await feed("q=66325&date=2027-01-24")).length, 0);
  assert.equal((await feed("q=66325&date=2027-01-25"))[0].status, "Cancelled");

  for (let i = 0; i < 80 && !logs.some(log => log.description?.includes("/126-14")); i++) {
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  const bulkLogs = logs.filter(log => log.description?.includes("/126-0"));
  assert.equal(bulkLogs.length, 1);
  assert.equal(bulkLogs[0].title, "15 trains · Full cancellation");
  assert.equal(bulkLogs[0].fields.find(field => field.name === "Journey date").value, "24 Jan 2027");
  assert.equal(bulkLogs[0].description.split("\n").length, 15);
  assert.match(bulkLogs[0].description, /\[56101\]\(https:\/\/rail-relay-tau\.vercel\.app\/notices\/126-14\)/);
  assert.ok(matchingLog("Published", "66325")[0]?.url.endsWith("/126-15"));

  // Mix publication times, windows and disjoint dates across a page boundary.
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Kolkata" }).format(new Date());
  const day = offset => new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
  const rows = [
    { dates: [day(-7), day(4)] }, { dates: [day(-1)] }, { dates: [day(-3)], rangeEnd: day(2) },
    { dates: [day(-7), day(-2)] }, { dates: [today] },
    ...Array.from({ length: 10 }, (_, i) => ({ dates: [day(14 - i)] })),
  ];
  await db.batch(rows.map((row, i) => db.prepare(
    "INSERT INTO notices(id, payload, published, source) VALUES(?, ?, ?, ?)",
  ).bind("order-" + i, JSON.stringify({ ...row, number: "9" + (1000 + i), name: "OrderCheck",
    status: "Delayed", from: "A", to: "B", change: "+30 min", impact: "Planned delay en route" }), day(i), origin)));
  const ordered = [...await feed("q=OrderCheck"), ...await feed("q=OrderCheck&offset=12")];
  assert.deepEqual(ordered.map(n => n.journeyDate), [0, 0, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, -1, -2].map(day));
  assert.deepEqual(ordered.slice(0, 2).map(n => n.id), ["order-4", "order-2"]);
  const historic = await feed("q=OrderCheck&date=" + day(-7));
  assert.equal(historic.every(n => n.journeyDate === day(-7)), true);
  assert.deepEqual(historic.map(n => n.archived).sort(), [false, true]);

  const ongoing = { dates: [day(-10)], effectiveFrom: true, number: "92000", name: "OrderCheck",
    status: "Stop added", from: "A", to: "B" };
  await db.prepare("INSERT INTO notices (id, payload, published, source) VALUES (?, ?, ?, ?)")
    .bind("order-ongoing", JSON.stringify(ongoing), day(-10), origin).run();
  const [archived, reachable, active] = await Promise.all([
    feed("q=OrderCheck&scope=archive"),
    feed("id=order-1&scope=active"),
    feed("q=OrderCheck&scope=active"),
  ]);
  assert.deepEqual(archived.map(n => n.id), ["order-1", "order-3"]);
  assert.ok(archived.every(n => n.archived));
  assert.equal(reachable[0].archived, true);
  assert.equal(active.length, 12);
  assert.ok(active.every(n => !n.archived));
  assert.ok(active.some(n => n.id === "order-4"));
  assert.ok(active.some(n => n.id === "order-2"));
  const [stillCurrent] = await feed("q=92000&scope=active");
  assert.equal(stillCurrent.archived, false);
  const archivedPage = await runtime.dispatchFetch(origin + "/notices/order-1");
  assert.equal(archivedPage.status, 200);
  assert.match(await archivedPage.text(), /view=archive">← Archived updates/);

  // A busy date must leave room for the following days, with stable pagination within a date.
  const groupRows = [
    ...Array.from({ length: 20 }, () => ({ dates: [today] })),
    ...Array.from({ length: 5 }, () => ({ dates: [day(1)] })),
    ...[2, 3, 4, 5].map(offset => ({ dates: [day(offset)] })),
    { dates: [day(-10)], effectiveFrom: true },
  ];
  await db.batch(groupRows.map((row, i) => db.prepare(
    "INSERT INTO notices(id, payload, published, source) VALUES(?, ?, ?, ?)",
  ).bind("group-" + i, JSON.stringify({ ...row, number: String(93000 + i), name: "GroupCheck",
    status: "Delayed", from: "A", to: "B", change: "+30 min", impact: "Planned delay en route" }), day(i), origin)));

  const groupFeed = async parameters => {
    const response = await runtime.dispatchFetch(origin + "/api/notices?q=GroupCheck&scope=active&" + parameters);
    assert.equal(response.status, 200);
    return response.json();
  };
  const homePage = await groupFeed("grouped=1");
  assert.deepEqual(homePage.groups, [
    { key: today, more: true }, { key: day(1), more: true },
    { key: day(2), more: false }, { key: day(3), more: false },
  ]);
  assert.equal(homePage.more, true);
  assert.deepEqual(homePage.items.map(n => n.journeyDate), [0, 0, 0, 0, 1, 1, 1, 1, 2, 3].map(day));
  const moreDays = await groupFeed("grouped=1&offset=4");
  assert.deepEqual(moreDays.groups.map(group => group.key), [day(4), day(5), "ongoing"]);
  assert.equal(moreDays.more, false);

  const moreForDay = last => groupFeed(new URLSearchParams({
    group: today, before: last.published, beforeId: last.id,
  }));
  const firstExtras = await moreForDay(homePage.items[3]);
  assert.equal(firstExtras.items.length, 12);
  assert.equal(firstExtras.more, true);
  const finalExtras = await moreForDay(firstExtras.items.at(-1));
  assert.equal(finalExtras.more, false);
  assert.deepEqual([...homePage.items.slice(0, 4), ...firstExtras.items, ...finalExtras.items].map(n => n.id),
    Array.from({ length: 20 }, (_, i) => "group-" + (19 - i)));
});
