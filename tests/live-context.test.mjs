import assert from "node:assert/strict";
import test from "node:test";
import { recentTrafficStation, trafficClues, weekdayDelays } from "../src/client/live-context-data.ts";

const now = Date.parse("2026-12-22T00:02:00+05:30");
const recent = now - 2 * 60_000;
const stale = now - 11 * 60_000;
const runDay = "2026-12-21";
const row = (train, from, next, departed = 1, live = 1, day = 0) =>
  [train, 2, day, 10.1, 76.4, 180, 18, departed, live, from, 45, next, 60, 45];

test("traffic clues require a recent observation on the exact section and selected overnight run", () => {
  const rows = [
    row("12625", "SRR", "WKI", 0, 1, 1),
    row("12625", "TCR", "AWY", 0),
    row("16606", "WKI", "SRR"),
    row("12624", "SRR", "WKI"),
    row("16305", "AWY", "SRR"),
    row("16304", "WKI", "SRR", 1, 0),
    row("16302", "SRR", "WKI"),
  ];
  const snapshot = {
    success: true, data: rows,
    meta: { timestamp: new Date(recent).toISOString(), observedAtMs: rows.map((_, i) => i === 6 ? stale : recent) },
  };
  const clues = trafficClues(snapshot, "12625", runDay, "SRR", true, now);
  assert.equal(clues.ahead.train, "12624");
  assert.equal(clues.opposite.train, "16606");
  assert.equal(trafficClues(snapshot, "12625", runDay, "SRR", false, now).ahead, undefined);
  assert.equal(trafficClues(snapshot, "12625", "2026-12-22", "SRR", true, now), undefined);
  assert.equal(trafficClues(snapshot, "12625", runDay, "SRR", true, now + 11 * 60_000), undefined);
  assert.equal(trafficClues({...snapshot, meta: { timestamp: snapshot.meta.timestamp }}, "12625", runDay, "SRR", true, now), undefined);
  assert.equal(recentTrafficStation({state: "running", station: "SRR", updated: stale}, now), undefined);
});

test("weekday comparisons count earlier recorded arrivals at the chosen train and station", () => {
  const data = {
    train_no: "06265", station_code: "SRR",
    data: [
      ["2026-12-21", 15], ["2026-12-20", 22], ["2026-12-19", -3], ["2026-12-18", 0],
      ["2026-12-14", 23], ["2026-12-14", 23], ["2026-12-07", 12], ["2026-11-30", 30],
      ["2026-11-23", -2], ["2026-11-16", null], ["2026-11-09", 9], ["2026-11-09", 40], ["2026-09-21", 50],
    ].map(([date, delay_min]) => ({date, delay_min})),
  };
  assert.deepEqual(weekdayDelays(data, "06265", "SRR", runDay, 15), {
    weekday: "Monday",
    same: {count: 4, late: 2, median: 18},
    others: {count: 3, late: 1, median: 0},
  });
  assert.equal(weekdayDelays(data, "06265", "TCR", runDay, 15), undefined);
});
