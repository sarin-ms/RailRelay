import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseNotices } from "../src/worker/parse.ts";

const shoranur = `🚨 RESCHEDULING OF TRAIN NO. 56604 – SHORANUR JN – COIMBATORE JN PASSENGER
Due to track maintenance works in various locations under the Palakkad Division, the following train will be rescheduled.
🔴 *Train No. 56604 – Shoranur Jn – Coimbatore Jn Passenger*
📅 Date of Journey: 22 December 2026 (Tuesday)
🕗 Scheduled Departure: 8:20 AM from Shoranur Jn
🕘 Revised Departure: 9:00 AM from Shoranur Jn
The train will be delayed by 40 minutes on the same day.`;

test("a repeated heading and delay sentence represent one rescheduling", () => {
  const { notices, errors } = parseNotices(shoranur);
  assert.deepEqual(errors, []);
  assert.equal(notices.length, 1);
  assert.equal(notices[0].change, "08:20 → 09:00");
  assert.equal(notices[0].status, "Rescheduled");
  assert.deepEqual(notices[0].dates, ["2026-12-22"]);
});

test("cross-year lists stay with their train", () => {
  const { notices, errors } = parseNotices(`🔹 Train No. 12218 – Chandigarh – Thiruvananthapuram North Kerala Sampark Kranti SF Express
📅 Journey commencing on December 9, 16, 23 & 30, 2026 and January 6, 2027.
🕐 Will be delayed enroute by 30 minutes.
🔹 Train No. 10215 – Madgaon Jn – Ernakulam Jn Weekly SF Express
Journey commencing on December 13, 20 & 27, 2026 and January 3, 2027.
Will be delayed enroute by 1 hour.`);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices[0].dates, ["2026-12-09", "2026-12-16", "2026-12-23", "2026-12-30", "2027-01-06"]);
  assert.equal(notices[1].dates.length, 4);
  assert.equal(notices[0].to, "Thiruvananthapuram North");
  assert.equal(notices[1].change, "+60 min");
});

test("separate diversion ranges and cropped notices", () => {
  const { notices, errors } = parseNotices(`1. Train No. 18189 Tatanagar – Ernakulam Express
Journey commencing from 20th to 29th January 2027
Will be diverted via Rajkharsawan Jn – Jaroli – Jakhapura Jn
Skipping stoppages at Chakradharpur, Goilkera and Bobbili Jn.
2. Train No. 18190 Ernakulam – Tatanagar Express
Journey commencing from 19th to 28th January 2027
Will be diverted via Vizianagaram Jn – Brahmapur
Skipping stoppages at Bobbili Jn and Goilkera.
3. Train No. 13351 Dhanbad – Alappuzha Express
Journey commencing from 20th to 29th January 2027
Will be diverted via Rourkela Jn`);
  assert.equal(notices.length, 2);
  assert.equal(notices[0].rangeEnd, "2027-01-29");
  assert.equal(notices[1].rangeEnd, "2027-01-28");
  assert.match(errors[0], /13351/);
});

test("preserves leading zeroes, 12-hour departures and multiple dates", () => {
  const { notices } = parseNotices(`🔴 Train No. 06081 – Thiruvananthapuram North – Santragachi Jn Express Special
📅 Journey Dates: 18th & 25th December 2026 (Fridays)
⏰ Departure: Thiruvananthapuram North at 2:15 PM
⏰ Arrival: Santragachi Jn at 2:45 PM on the 3rd day (Sunday)`);
  assert.equal(notices[0].number, "06081");
  assert.equal(notices[0].change, "14:15");
  assert.deepEqual(notices[0].dates, ["2026-12-18", "2026-12-25"]);
});

test("reject impossible dates and inconsistent times", () => {
  for (const bad of ["31 February 2026", "22 December", "22 December 2026 except Sundays"]) {
    assert.equal(parseNotices(shoranur.replace("22 December 2026", bad)).notices.length, 0);
  }
  assert.equal(parseNotices(shoranur.replace("9:00 AM", "9:50 AM")).notices.length, 0);
});

test("distinguishes full cancellations from partial service", () => {
  const start = "Train No. 16346 – Kochi – Mumbai Express\nJourney date: 3 December 2026\n";
  assert.equal(parseNotices(start + "Will be fully cancelled.").notices[0].status, "Cancelled");
  assert.equal(parseNotices(start + "Will be partially cancelled.").notices.length, 0);
});

const sabarimala = readFileSync(new URL("./fixtures/sabarimala-special.txt", import.meta.url), "utf8");

test("Sabarimala special trains expand weekly dates across years", () => {
  const { notices, errors } = parseNotices(sabarimala);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices.map(notice => [notice.number, notice.status]), [["07331", "Special"], ["07332", "Special"]]);
  assert.deepEqual(notices[0].dates, ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]);
  assert.deepEqual(notices[1].dates, ["2026-12-23", "2026-12-30", "2027-01-06", "2027-01-13"]);
  assert.equal(notices[0].rangeEnd, undefined);
  assert.equal(notices[1].rangeEnd, undefined);
  assert.equal(notices[0].change, "20:30");
  assert.equal(notices[0].arrival, "21:30 IST · Tuesday");
  assert.equal(notices[1].change, "02:30");
  assert.equal(notices[1].arrival, "05:00 IST · Thursday");
  assert.equal(notices[0].stops.length, 26);
  assert.equal(notices[1].stops.length, 26);
  assert.deepEqual(notices[0].stops.find(stop => stop.station === "Kadur Jn"), {
    station: "Kadur Jn", arrival: { time: "00:08", day: 2 }, departure: { time: "00:10", day: 2 },
  });
  assert.deepEqual(notices[1].stops.find(stop => stop.station === "Arsikere Jn"), {
    station: "Arsikere Jn", arrival: { time: "23:55", day: 1 }, departure: { time: "00:05", day: 2 },
  });
});

test("an inconsistent weekly service count blocks only the affected train", () => {
  const { notices, errors } = parseNotices(sabarimala.replace("(4 services)", "(5 services)"));
  assert.deepEqual(notices.map(notice => notice.number), ["07332"]);
  assert.match(errors[0], /07331 .* number of services/);
});

test("emoji-numbered partial terminations retain the cancelled stretch", () => {
  const post = readFileSync(new URL("./fixtures/palakkad-cancellations.txt", import.meta.url), "utf8");
  const { notices, errors } = parseNotices(post);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices.map(notice => notice.number), ["56603", "16843", "66605", "56608", "66623"]);
  assert.deepEqual(notices.map(notice => notice.status), Array(5).fill("Cancelled"));
  assert.equal(notices[0].impact, "Palakkad Jn → Shoranur Jn cancelled");
  assert.equal(notices[3].terminatesAt, "Parli");
  assert.equal(notices[4].change, "Full route");
  assert.deepEqual(notices[4].dates, ["2026-12-13", "2026-12-19", "2026-12-27"]);
});

const ahmedabad = readFileSync(new URL("./fixtures/ahmedabad-timings.txt", import.meta.url), "utf8");

test("numbered Ahmedabad headings preserve station arrival and departure changes", () => {
  const { notices, errors } = parseNotices(ahmedabad);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices.map(n => n.number), ["19578", "20910", "20924"]);
  for (const notice of notices) {
    assert.deepEqual(notice.dates, ["2026-12-09"]);
    assert.equal(notice.rangeEnd, "2027-04-24");
    assert.equal(notice.status, "Rescheduled");
    assert.equal(notice.impact, "Ahmedabad Jn");
  }
  assert.equal(notices[2].to, "Tirunelveli Jn");
  assert.deepEqual(notices[0].stationTimings, [{
    station: "Ahmedabad Jn",
    existing: { arrival: "03:00", departure: "03:10" },
    revised: { arrival: "02:50", departure: "03:00" },
  }]);
  assert.deepEqual(notices[2].stationTimings[0].revised, { arrival: "09:00", departure: "09:10" });
});

test("an incomplete timing pair blocks only the affected train", () => {
  const { notices, errors } = parseNotices(ahmedabad.replace("02:50 AM / 03:00 AM", "02:50 AM"));
  assert.deepEqual(notices.map(n => n.number), ["20910", "20924"]);
  assert.match(errors[0], /^19578 .*arrival and departure/);
});

const patna = readFileSync(new URL("./fixtures/patna-diversion.txt", import.meta.url), "utf8");

test("diversion windows, routes and skipped stops stay with each direction", () => {
  for (const post of [patna, patna.replaceAll("*", "\\*").replaceAll("\n", "\\\r\n"),
    patna.replaceAll("\n* ", "\n• ").replaceAll("Route:*\n", "Route:* ")]) {
    const { notices, errors } = parseNotices(post);
    assert.deepEqual(errors, []);
    assert.deepEqual(notices.map(n => [n.number, n.status, n.dates, n.rangeEnd, n.tripCount]), [
      ["22669", "Diverted", ["2027-01-16"], "2027-03-06", 8],
      ["22670", "Diverted", ["2027-01-19"], "2027-03-02", 7],
    ]);
    assert.equal(notices[0].via, "Manikpur Jn - Prayagraj Chheoki Jn - Mirzapur - Pt. Deen Dayal Upadhyaya Jn");
    assert.equal(notices[1].via, "Pt. Deen Dayal Upadhyaya Jn - Mirzapur - Prayagraj Chheoki Jn - Manikpur Jn");
    assert.equal(notices[0].skipped, "Prayagraj Jn, Prayagraj Rambagh, Gyanpur Road, Varanasi");
    assert.equal(notices[1].skipped, "Varanasi, Gyanpur Road, Prayagraj Jn");
  }
});

test("reject a broken diversion without losing the valid direction", () => {
  for (const post of [patna.replace("8 trips", "0 trips"), patna.replace("8 trips", "80 trips"),
    patna.replace(/Manikpur Jn .+\n/, "\n"), patna.replace(/\* Prayagraj Jn[\s\S]*?Varanasi/, "")]) {
    const { notices, errors } = parseNotices(post);
    assert.deepEqual(notices.map(n => n.number), ["22670"]);
    assert.match(errors[0], /^22669 /);
  }
});

test("alternative headings, date formats and delay labels work together", () => {
  const headings = ["🔵 12345 – Ernakulam – Patna Express", "Train Number: 12345 Ernakulam to Patna Express",
    "1) 12345 Ernakulam → Patna Express", "Train No.: 12345 Ernakulam – Patna Express"];
  for (const title of headings) {
    for (const date of ["DOJ: 16.01.2027", "JCO 16/01/2027", "Journey starting on 16th January 2027",
      "Date:\n2027-01-16", "On 16 Jan 2027"]) {
      const result = parseNotices([title, date, "Delay: 1 hr 15 mins"].join("\n"));
      assert.deepEqual(result.errors, [], title + " " + date);
      assert.equal(result.notices[0].change, "+75 min");
      assert.deepEqual(result.notices[0].dates, ["2027-01-16"]);
    }
  }
});

test("numeric ranges and departure aliases preserve journey and time", () => {
  const post = "Train No. 12345 Kochi – Patna Express\nEffective from 12/12/2026 till 05/01/2027\nOriginal departure time: 21:45\nNew dep: 22:15";
  const result = parseNotices(post);
  assert.deepEqual(result.errors, []);
  assert.equal(result.notices[0].rangeEnd, "2027-01-05");
  assert.equal(result.notices[0].impact, "Leaves 30 min later");
});

test("do not guess at ambiguous dates, corrections, negation or partial posts", () => {
  const base = "Train No. 12345 Kochi – Patna Express\nDOJ: 16/01/2027\nWill be delayed by 25 minutes.";
  for (const post of [base.replace("16/01/2027", "16/01/27"), base.replace("16/01/2027", "31/04/2027"),
    base.replace("will be", "will not be").replace("Will be", "Will not be"),
    "RESTORATION OF SERVICE\n" + base, base + "\nDOJ: 18/01/2027", base + "\nRead more"]) {
    const result = parseNotices(post);
    assert.equal(result.notices.length, 0, post);
    assert.ok(result.errors.length);
  }
});

const westCoast = "🚨 *TRAIN DELAY UPDATE* 🚨\n\n🔴 *22638 – Mangaluru Central – Dr MGR Chennai Central West Coast SF Express*\n\n*Train No. 22638 West Coast SF Express*, commencing its journey from Mangaluru Central on *18th December 2026*, will be *delayed enroute by 2 hours and 30 minutes.*\n\n*Reason: Due to track and power block work for the construction of Foot Over Bridge (FOB) girders in Chennai Division.*\n\n*Community bulletin* ✅";

test("a repeated train number inside a delay sentence stays with the route", () => {
  for (const input of [westCoast, westCoast.replaceAll("*", "\\*").replaceAll("\n", "\\\r\n")]) {
    const { notices, errors } = parseNotices(input);
    assert.deepEqual(errors, []);
    assert.equal(notices.length, 1);
    const [train] = notices;
    assert.equal(train.number, "22638");
    assert.equal(train.from, "Mangaluru Central");
    assert.equal(train.to, "Dr MGR Chennai Central");
    assert.deepEqual(train.dates, ["2026-12-18"]);
    assert.equal(train.change, "+150 min");
    assert.equal(train.status, "Delayed");
    assert.match(train.reason, /Foot Over Bridge/);
  }
});

const reschedule = readFileSync(new URL("./fixtures/inline-reschedule.txt", import.meta.url), "utf8");
const christmas = readFileSync(new URL("./fixtures/christmas-special.txt", import.meta.url), "utf8");

test("the bilingual reschedule uses the explicit date and the two departures", () => {
  for (const input of [reschedule, reschedule.replaceAll("*", "\\*").replaceAll("\n", "\\\r\n")]) {
    const { notices, errors } = parseNotices(input);
    assert.deepEqual(errors, []);
    assert.equal(notices.length, 1);
    const [notice] = notices;
    assert.equal(notice.number, "22656");
    assert.equal(notice.from, "Hazrat Nizamuddin");
    assert.equal(notice.to, "Ernakulam");
    assert.deepEqual(notice.dates, ["2026-12-18"]);
    assert.equal(notice.status, "Rescheduled");
    assert.equal(notice.change, "05:00 → 10:00");
    assert.equal(notice.impact, "Leaves 300 min later");
    assert.match(notice.reason, /pairing train 22655/);
  }
  assert.equal(parseNotices(reschedule.replace("Delayed by 5 hours", "Delayed by 4 hours")).notices.length, 0);
});

test("Christmas specials keep separate journey dates, overnight stops and arrivals", () => {
  const { notices, errors } = parseNotices(christmas);
  assert.deepEqual(errors, []);
  assert.deepEqual(notices.map(n => [n.number, n.change, n.arrival, n.stops?.length]), [
    ["06265", "15:45", "10:55 IST · the next day", 20],
    ["06266", "14:15", "09:10 IST · the next day", 20],
  ]);
  assert.deepEqual(notices[0].dates, ["2026-12-21", "2026-12-28"]);
  assert.deepEqual(notices[1].dates, ["2026-12-22", "2026-12-29"]);
  assert.deepEqual(notices[0].stops[11].arrival, { time: "00:18", day: 2 });
  assert.deepEqual(notices[1].stops.at(-1).arrival, { time: "09:10", day: 2 });
});

const panakudi = readFileSync(new URL("./fixtures/added-stops.txt", import.meta.url), "utf8");

test("shared effective dates produce ongoing added-stop notices in both directions", () => {
  for (const text of [panakudi, panakudi.replaceAll("*", "\\*").replaceAll("\n", "\\\r\n")]) {
    const { notices, errors } = parseNotices(text);
    assert.deepEqual(errors, []);
    assert.deepEqual(notices.map(({ number, status, dates, effectiveFrom, addedStops }) => [
      number, status, dates, effectiveFrom, addedStops[0].station, addedStops[0].arrival.time, addedStops[0].departure.time,
    ]), [
      ["16729", "Stop added", ["2026-12-18"], true, "North Panakudi", "02:34", "02:35"],
      ["16730", "Stop added", ["2026-12-18"], true, "North Panakudi", "22:04", "22:05"],
    ]);
  }
});

test("a train's dates override the shared date and a bounded effective notice has an end", () => {
  const text = panakudi
    .replace("18th December 2026", "18th December 2026 to 5th January 2027")
    .replace("*North Panakudi*: 10:04", "Date of journey: 25 December 2026\n*North Panakudi*: 10:04");
  const { notices, errors } = parseNotices(text);
  assert.deepEqual(errors, []);
  assert.equal(notices[0].rangeEnd, "2027-01-05");
  assert.equal(notices[0].effectiveFrom, undefined);
  assert.deepEqual(notices[1].dates, ["2026-12-25"]);
  assert.equal(notices[1].effectiveFrom, undefined);
});

test("an ordinary shared journey date does not create an ongoing update", () => {
  const { notices, errors } = parseNotices(panakudi.replace("Effective from", "Journey date:"));
  assert.deepEqual(errors, []);
  assert.deepEqual(notices.map(n => n.effectiveFrom), [undefined, undefined]);
  assert.deepEqual(notices.map(n => n.dates), [["2026-12-18"], ["2026-12-18"]]);
});

const groupedCancellation = readFileSync(new URL("./fixtures/grouped-cancellations.txt", import.meta.url), "utf8");
const groupedNumbers = [
  ["16237", "16249"],
  ["16305", "16326", "16325", "16238", "20634", "20633", "16250", "26659", "26660"],
  ["16308"],
];

test("forward date headings assign all twelve cancellation notices even after a duplicate paste", () => {
  const repeated = (groupedCancellation + "\n" + groupedCancellation)
    .replaceAll("*", "\\*").replaceAll("\n", "\\\r\n");
  for (const post of [groupedCancellation, repeated]) {
    const { notices, errors } = parseNotices(post);
    assert.deepEqual(errors, []);
    assert.equal(notices.length, 12);
    for (const [i, numbers] of groupedNumbers.entries()) {
      const date = "2027-01-" + (23 + i);
      assert.deepEqual(notices.filter(n => n.dates[0] === date).map(n => n.number), numbers);
    }
    assert.ok(notices.every(n => n.status === "Cancelled" && n.dates.length === 1 && !n.effectiveFrom));
    assert.equal(notices.find(n => n.number === "20634").to, "Kasaragod");
  }
});

test("a change in the date heading limits a bad date to its own group", () => {
  const { notices, errors } = parseNotices(groupedCancellation.replace("24 January 2027", "31 February 2027"));
  assert.deepEqual(notices.map(n => n.number), ["16237", "16249", "16308"]);
  assert.equal(errors.length, 9);
  assert.ok(errors.every(error => error.includes("Check the calendar date")));
});

test("a date can apply to the same train again and a partial group cannot inherit full cancellation", () => {
  const mixed = "Full cancellation\nJourney date: 23 January 2027\n" +
    "Train No. 16729 Madurai – Punalur Express\nJourney date: 24 January 2027\n" +
    "Train No. 16729 Madurai – Punalur Express\nPartial cancellation\nJourney date: 25 January 2027\n" +
    "Train No. 16730 Punalur – Madurai Express";
  const { notices, errors } = parseNotices(mixed);
  assert.deepEqual(notices.map(n => n.dates), [["2027-01-23"], ["2027-01-24"]]);
  assert.match(errors[0], /16730 .*short-termination station/);
});

test("the sixteen passenger cancellations stay in their two dated groups", () => {
  const original = readFileSync(new URL("./fixtures/passenger-cancellations.txt", import.meta.url), "utf8");
  const pasted = original.replaceAll("*", "\\*").replaceAll("\n", "\\\r\n");
  const { notices, errors } = parseNotices(pasted);
  assert.deepEqual(errors, []);
  assert.equal(notices.length, 16);
  assert.equal(notices.filter(n => n.dates[0] === "2027-01-24").length, 15);
  assert.deepEqual(notices.filter(n => n.dates[0] === "2027-01-25").map(n => n.number), ["66325"]);
  assert.ok(notices.every(n => n.status === "Cancelled"));
});
test("a revised-time notice can give the delay instead of the original departure", () => {
  const result = parseNotices([
    "Train No. 12626 – New Delhi – Thiruvananthapuram Central",
    "Departure Date: 21-12-2026",
    "Revised Time: 11:00 PM",
    "Delay: 2 hours 50 minutes",
    "Reason: Late arrival of pairing train 12625 Thiruvananthapuram Central – New Delhi Kerala SF Express.",
  ].join("\n"));
  assert.deepEqual(result.errors, []);
  assert.equal(result.notices.length, 1);
  assert.equal(result.notices[0].status, "Rescheduled");
  assert.equal(result.notices[0].change, "Revised departure 23:00");
  assert.equal(result.notices[0].impact, "Leaves 170 min later");
});
