import test from "node:test";
import assert from "node:assert/strict";
import { parseRelease } from "../src/worker/railway-press.ts";

function parse(lines, date = "01.11.2026", rows = []) {
  const paragraphs = ["SOUTHERN RAILWAY PRESS RELEASE", "No. 563 /2026-27 " + date, ...lines];
  return parseRelease({ paragraphs, rows }, "2026-12-18");
}

test("only official issue dates from November through today are eligible", () => {
  const news = "Track inspection on 02.11.2026 and awards for staff";
  assert.equal(parse([news], "31.10.2026"), undefined);
  assert.equal(parse([news], "19.12.2026"), undefined);
  assert.deepEqual(parse([news]).notices, []);
  assert.equal(parseRelease({ paragraphs: ["Train No. 12345 on 05.12.2026"], rows: [] }, "2026-12-18"), undefined);
});

test("special trains keep their date lists, weekly schedules and arrival day", () => {
  const { notices } = parse([
    "Train No. 01234/01235 North – South – North Specials:",
    "Train No. 01234 North – South Express Special will leave North at 23.45 hrs on every Monday from 21st December, 2026 to 11th January, 2027 and reach South at 10.55 hrs, the next day (4 Services).",
    "In return direction, Train No. 01235 South – North Special will leave South at 16.00 hrs on 24th & 31st December 2026 (Thursdays) and reach North at 09.00 hrs on Friday (2 Services).",
    "Advance reservation opens on 20.12.2026",
  ]);
  assert.deepEqual(notices.map(n => n.number), ["01234", "01235"]);
  assert.deepEqual(notices[0].dates, ["2026-12-21", "2026-12-28", "2027-01-04", "2027-01-11"]);
  assert.deepEqual(notices[1].dates, ["2026-12-24", "2026-12-31"]);
  assert.equal(notices[0].arrival, "10:55 IST · next day");
});

test("mixed disruptions are scoped to their own train and reject contradictory information", () => {
  const train = n => "Train No. " + n + " North – South Express scheduled to leave North at 22.00 hrs on 05.12.2026 ";
  const { notices, review } = parse([
    train(12345) + "is rescheduled to leave North at 00.15 hrs on 06.12.2026 (Late by 2 hours 15 mins)",
    train(12346) + "will be diverted to run via East and West skipping stoppages at Central.",
    train(12347) + "will be regulated/delayed by 2 hours 10 minutes enroute.",
    train(12348) + "is fully cancelled.",
    train(12349) + "is rescheduled to leave North at 23.00 hrs (Late by 90 mins)",
    train(12350) + "will not be cancelled.",
    train(12351) + "will be short terminated at East. The train will be partially cancelled between East and South",
  ]);
  assert.deepEqual(notices.map(n => n.status), ["Rescheduled", "Diverted", "Delayed", "Cancelled", "Cancelled"]);
  assert.equal(notices[0].impact, "Leaves 135 min later");
  assert.equal(notices[1].skipped, "Central");
  assert.equal(notices[2].change, "+130 min");
  assert.equal(notices[4].terminatesAt, "East");
  assert.equal(review, true);
});

test("a six-month experimental stop expires and two coach windows preserve the gap", () => {
  const { notices } = parse([
    "Additional stoppage at Central station for a period of six months",
    "Train No. 16101 North – South Express will be temporarily augmented with One AC Coach from 19th December, 2026 to 15th January, 2027 and from 17th January to 19th January, 2027",
  ], "18.12.2026", [
    ["Sl.", "Train No.", "Journey commencing on with effect from", "Timings at Central station"],
    ["1", "Train No. 12345 North – South Express", "19.12.2026", "09.20/09.21"],
  ]);
  assert.equal(notices[0].rangeEnd, "2027-06-18");
  assert.equal(notices[0].effectiveFrom, undefined);
  assert.equal(notices[1].rangeEnd, "2027-01-15");
  assert.deepEqual(notices[2].dates, ["2027-01-17"]);
});
