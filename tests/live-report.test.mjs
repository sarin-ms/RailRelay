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
    arrivalStation: undefined, nextStation: undefined, stops: [],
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

test("a pass-through uses the next scheduled arrival and never queries the origin or another pass-through", () => {
  const timetable = [
    {station_code: "CLT", stops: true, sno: 0, sch_arrival_time: "13:45"},
    {station_code: "KN", stops: false, sch_arrival_time: "14:03"},
    {station_code: "VLI", stops: false, sch_arrival_time: "14:07"},
    {station_code: "TIR", stops: true, sno: 7, sch_arrival_time: "14:19"},
    {station_code: "TVC", stops: true, sno: 81, sch_arrival_time: "21:25"},
  ];
  const run = {
    running_status: "running", source_station: "CLT", destination_station: "TVC", days_schedule: timetable,
  };
  assert.equal(readLiveReport({...run, curStn: "TIR"}).arrivalStation, "TIR");
  const passing = readLiveReport({...run, curStn: "KN"});
  assert.equal(passing.arrivalStation, "TIR");
  assert.deepEqual(passing.stops, [
    {code: "CLT", arrival: false}, {code: "TIR", arrival: true}, {code: "TVC", arrival: true},
  ]);
  assert.equal(readLiveReport({...run, curStn: "CLT"}).arrivalStation, "TIR");
  assert.equal(readLiveReport({
    ...run, curStn: "VLI", days_schedule: timetable.filter(stop => stop.station_code !== "VLI"),
    pitstop_next_to_curstn: {station_code: "TIR", sno: 7},
  }).arrivalStation, "TIR");
  assert.equal(readLiveReport({...run, curStn: "UNKNOWN"}).arrivalStation, undefined);
  assert.equal(readLiveReport({...run, running_status: "end", curStn: "UNKNOWN"}).arrivalStation, "TVC");
  assert.equal(readLiveReport({...run, running_status: "not_started"}).arrivalStation, "TIR");
});
