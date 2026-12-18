import test from "node:test";
import assert from "node:assert/strict";
import { addedStops, timetable, stationChanges } from "../src/worker/railway-tables.ts";

const paired = [
  ["Train No. 07331 Hubballi – Kollam Express Special", "↓", "Station", "↑", "Train No. 07332 Kollam – Hubballi Express Special"],
  ["20.30 (Monday)", "(d)", "Hubballi", "(a)", "05.00 (Thursday)"],
  ["00.35/00.45 (Tuesday)", "(a/d)", "Arsikere", "(a/d)", "23.55/00.05 (Wednesday)"],
  ["09.40/09.50", "(a/d)", "Erode", "(a/d)", "13.15/13.25"],
  ["21.30 (Tuesday)", "(a)", "Kollam", "(d)", "02.30 (Wednesday)"],
];

test("reads both directions independently, including midnight during a stop", () => {
  const outbound = timetable(paired, "07331", "20:30", "21:30");
  assert.equal(outbound[0].station, "Hubballi");
  assert.deepEqual(outbound[1].arrival, { time: "00:35", day: 2 });
  const inbound = timetable(paired, "07332", "02:30", "05:00");
  assert.equal(inbound[0].station, "Kollam");
  assert.deepEqual(inbound[2], {
    station: "Arsikere", arrival: { time: "23:55", day: 1 }, departure: { time: "00:05", day: 2 },
  });
  assert.deepEqual(inbound.at(-1), { station: "Hubballi", arrival: { time: "05:00", day: 2 } });
});

test("only includes a complete timetable consistent with the numbered service and both endpoints", () => {
  const oneWay = [
    ["Train No. 06541 KSR Bengaluru – Mangaluru Central One-Way Special"],
    ["Station", "↓", "Timings"],
    ["KSR Bengaluru", "(d)", "23.35 (Monday)"],
    ["Krishnarajapuram", "(a/d)", "00.03/00.05 (Tuesday)"],
    ["Kozhikode", "(a/d)", "12.01/12.05"],
    ["Mangaluru Central", "(a)", "20.15 (Tuesday"],
  ];
  assert.equal(timetable([...oneWay, ...paired], "06541", "23:35", "20:15").length, 4);
  const direct = [["Station", "↓", oneWay[0][0]], ...oneWay.slice(2)];
  assert.equal(timetable(direct, "06541", "23:35", "20:15").length, 4);
  assert.equal(timetable(direct.map(row => row.toReversed()), "06541", "23:35", "20:15").length, 4);
  assert.deepEqual(timetable(paired, "07331", "20:31", "21:30"), []);
  assert.deepEqual(timetable(paired, "07331", "20:30", "21:35"), []);
  assert.deepEqual(timetable(paired, "07333", "20:30", "21:30"), []);
  for (const bad of ["00:75/01:00", "00:03/00:02", "00:03", ""]) {
    oneWay[3][2] = bad;
    assert.deepEqual(timetable(oneWay, "06541", "23:35", "20:15"), []);
  }
});

test("an additional stop table only adds the station announced in the release", () => {
  const rows = [
    ["Train No. 16729 Madurai- Punalur Express with effect from Journey commencing on 18.12.2026", "↓", "Station", "↑",
      "Train No.16730 Punalur- Madurai Express with effect from Journey commencing on 18.12.2026"],
    ["02.23/02.25", "a/d", "Valliyur", "a/d", "22.36/22.38"],
    ["02.34/02.35", "a/d", "North Panakudi", "a/d", "22.04/22.05"],
  ];
  const text = "Additional stoppage at North Panakudi Station for Express Trains";
  const notices = addedStops(rows, text);
  assert.deepEqual(notices.map(item => [item.number, item.to, item.dates, item.addedStops[0].arrival.time]), [
    ["16729", "Punalur", ["2026-12-18"], "02:34"], ["16730", "Madurai", ["2026-12-18"], "22:04"],
  ]);
  assert.ok(notices.every(item => item.effectiveFrom && item.status === "Stop added" && item.impact === "North Panakudi"));
  assert.deepEqual(addedStops(rows, "Stoppages and timings"), []);
  assert.deepEqual(addedStops(rows, text + " withdrawn"), []);
});

test("uses each train's own effective date and rejects contradictory rows", () => {
  const rows = [
    ["Sl No.", "Train No. & Description", "Journey Commencing on with effect from", "Timings at Udupi Station (Arr/Dep)"],
    ["1", "Train No. 20923 Tirunelveli – Gandhidham BG Humsafar Express", "17.12.2026", "23.36 / 23.38"],
    ["2", "Train No. 20924 Gandhidham BG – Tirunelveli Humsafar Express", "21.12.2026", "06.00 / 06.02"],
  ];
  const text = "Additional stoppage at Udupi Station for Humsafar Express";
  const notices = addedStops(rows, text);
  assert.deepEqual(notices.map(item => [item.number, item.dates[0], item.addedStops[0].departure.time]), [
    ["20923", "2026-12-17", "23:38"], ["20924", "2026-12-21", "06:02"],
  ]);
  assert.deepEqual(addedStops(rows, "Additional stoppage at another Station"), []);
  rows.push(["3", rows[2][1], "22.12.2026", "06.00 / 06.02"]);
  rows[1][2] = "31.02.2026";
  assert.deepEqual(addedStops(rows, text), []);
});

test("keeps bounded temporary stops separate and never carries old times into a new period", () => {
  const description = "Train No. 12653 Chennai Egmore – Tiruchirappalli Express";
  const header = ["Sl. No", "Train No. & Name", "Journey commencing on"];
  const rows = [
    [...header, "Timings at Melmaruvathur in hrs (Arr/Dep)"], ["DOWN TRAINS"],
    ["1", description, "04.12.2026 to 31.12.2026", "00.53/00.55"],
    header, ["DOWN TRAINS"], ["1", description, "01.01.2027 to 21.01.2027"],
  ];
  const text = "Temporary stoppage at Melmaruvathur station";
  const [december, january] = addedStops(rows, text);
  assert.equal(december.rangeEnd, "2026-12-31");
  assert.equal(december.addedStops[0].arrival.time, "00:53");
  assert.equal(january.rangeEnd, "2027-01-21");
  assert.equal(january.effectiveFrom, undefined);
  assert.deepEqual(january.addedStops, [{ station: "Melmaruvathur" }]);
  const revised = [
    ["Train No.", "Train / Section", "Revised dates of stoppage at Melmaruvathur (January 2027)"],
    ["20683", "Tambaram – Sengottai SF Express", "03.01.2027, 05.01.2027 and 07.01.2027"],
  ];
  assert.deepEqual(addedStops(revised, text)[0].dates, ["2027-01-03", "2027-01-05", "2027-01-07"]);
});

test("groups revised timings by dated train and does not invent terminal departure times", () => {
  const header = ["Train No. & Description", "Station", "Existing (Arr/Dep)", "Revised (Arr/Dep)"];
  const service = "Train No. 22666 Coimbatore - KSR Bengaluru Uday Express";
  const rows = [
    [...header, "With effect from Journey Commencing on"],
    [service, "Krishnarajapuram", "11.44/11.45", "11.43/11.45", "11.11.2026"],
    [service, "KSR Bengaluru", "12.40 (Arr)", "12.45 (Arr)", "11.11.2026"],
  ];
  const [notice] = stationChanges(rows, "Revision in timings");
  assert.equal(notice.to, "KSR Bengaluru");
  assert.equal(notice.effectiveFrom, true);
  assert.equal(notice.stationTimings.length, 2);
  assert.deepEqual(notice.stationTimings[1].revised, { arrival: "12:45", departure: "—" });
  assert.deepEqual(stationChanges([header, rows[2].slice(0, 4)], "Published on 09.11.2026"), []);
  const [common] = stationChanges([header, rows[2].slice(0, 4)], "With effect from the journey commencing on and from 21.11.2026");
  assert.deepEqual(common.dates, ["2026-11-21"]);
  rows.push([service, "KSR Bengaluru", "12.40 (Arr)", "12.47 (Arr)", "11.11.2026"]);
  assert.deepEqual(stationChanges(rows, "Revision in timings"), []);
});
