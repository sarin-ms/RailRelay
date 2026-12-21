import assert from "node:assert/strict";
import test from "node:test";
import { railwayReasons, readLiveReport } from "../src/client/live-report.ts";

test("a recent station and a missing departure report remain distinct from a confirmed stop", () => {
  assert.deepEqual(readLiveReport({
    running_status: "running", curStn: "SRR", delay: 23,
    departed: true, departedCurStn: false, lastUpdateIsoDate: "2026-12-21T12:42:00+05:30", start_date: "21-12-2026",
  }), {
    state: "running", label: "Running", station: "SRR", delay: 23,
    departureReported: false, updated: Date.parse("2026-12-21T07:12:00Z"), day: "2026-12-21",
  });
  const limited = readLiveReport({data: {running_status: "running", delay: -1, lastUpdateIsoDate: "12:42"}});
  assert.equal(limited.delay, undefined);
  assert.equal(limited.updated, undefined);
  assert.equal(limited.departureReported, undefined);
  assert.equal(readLiveReport({running_status: "unknown"}), undefined);
  assert.equal(readLiveReport({success: false, running_status: "running"}), undefined);
});

test("reasons require the exact train, date and an official railway bulletin", () => {
  const day = "2026-12-21";
  const item = {
    number: "06265", journeyDate: day, status: "Delayed", reason: "Maintenance",
    source: "https://sr.indianrailways.gov.in/",
  };
  assert.deepEqual(railwayReasons([
    item, {...item, sample: true}, {...item, number: "06266"}, {...item, journeyDate: "2026-12-22"},
    {...item, reason: ""}, {...item, source: "https://sr.indianrailways.gov.in.example.com/"},
    {...item, source: "https://whatsapp.com/channel/example"}, {...item, status: "Special"},
    {...item, source: "http://sr.indianrailways.gov.in/"},
  ], "06265", day), [item]);
});
