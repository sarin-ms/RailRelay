import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { parseWithFallback } from "../src/worker/extract.ts";

const input = "Notice for 12625 from Thiruvananthapuram Central to New Delhi. Passengers starting on 21 December 2026 should expect a delay of 45 minutes near Ernakulam due to maintenance.";
const row = { number: "12625", from: "Thiruvananthapuram Central", to: "New Delhi",
  journey: "21 December 2026", kind: "delay", detail: "45 minutes", secondary: "" };
const model = (...trains) => ({ run: async () => ({ response: { trains } }) });

test("recover an unfamiliar message using exact evidence", async () => {
  const parsed = await parseWithFallback(input, model(row));
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.notices[0].change, "+45 min");
  assert.deepEqual(parsed.notices[0].dates, ["2026-12-21"]);
});

test("reject substituted fields, partial numbers, invalid dates and conflicting model output", async () => {
  for (const patch of [{ from: "Chennai" }, { to: "Mumbai" }, { number: "12626" }, { detail: "5 minutes" },
    { journey: "22 December 2026" }, { kind: "cancel" }, { detail: "2 hours" }, { from: null }]) {
    assert.equal((await parseWithFallback(input, model({ ...row, ...patch }))).notices.length, 0);
  }
  const multiple = input.replace(row.journey, "14 and 21 December 2026");
  assert.equal((await parseWithFallback(multiple, model(row))).notices.length, 0);
  const invalid = "31 February 2026";
  assert.equal((await parseWithFallback(input.replace(row.journey, invalid), model({ ...row, journey: invalid }))).notices.length, 0);
  assert.equal((await parseWithFallback(input, model(row, row))).notices.length, 0);
});

test("AI reads ordinary submissions and missing-date text but skips sensitive input", async () => {
  let calls = 0;
  const ai = { run: async () => { calls++; return {}; } };
  const plain = "Train No. 12345 Kochi – Patna Express\nJourney dates: 20 December 2026\nDelayed by 40 minutes.";
  assert.equal((await parseWithFallback(plain, ai)).notices.length, 1);
  for (const text of [input.replace(row.journey, "tomorrow"), input + " Read more", "Withdrawn " + input,
    "PNR 1234567890 " + input, input.replace("should expect", "should not expect")]) {
    assert.equal((await parseWithFallback(text, ai)).notices.length, 0);
  }
  assert.equal(calls, 5);
});

test("preserve valid sections and original errors on model failure", async () => {
  const text = "Train No. 12345 Kochi – Patna Express\nJourney dates: 20 December 2026\nDelayed by 40 minutes.\n" +
    "Train No. 12625 Thiruvananthapuram Central – New Delhi\n" + input;
  const both = await parseWithFallback(text, model(row));
  assert.deepEqual(both.notices.map(n => n.number), ["12345", "12625"]);
  assert.deepEqual(both.errors, []);
  for (const ai of [{ run: async () => { throw new Error("unavailable"); } }, { run: async () => ({ response: "bad json" }) },
    model({ ...row, journey: "20 December 2026", detail: "40 minutes" })]) {
    const result = await parseWithFallback(text, ai);
    assert.deepEqual(result.notices.map(n => n.number), ["12345"]);
    assert.match(result.errors[0], /12625/);
  }
});

test("validate each supported service change through the normal parser", async () => {
  const start = "12625 from Thiruvananthapuram Central to New Delhi on 21 December 2026 ";
  for (const [kind, change, detail, secondary, status] of [
    ["cancel", "has been fully cancelled.", "fully cancelled", "", "Cancelled"],
    ["reschedule", "has a revised departure of 11:30 AM instead of 10:15 AM.", "10:15 AM", "11:30 AM", "Rescheduled"],
    ["divert", "is diverted through Salem - Erode, skipping Kochi and Aluva.", "Salem - Erode", "Kochi and Aluva", "Diverted"],
    ["special", "is a Special departing at 10:15 AM.", "10:15 AM", "", "Special"],
  ]) {
    const result = await parseWithFallback(start + change, model({ ...row, kind, detail, secondary }));
    assert.equal(result.notices[0]?.status, status, kind);
  }
});

test("AI ignores a pairing train and a repeated translated date", async () => {
  const text = "Train 12625 from Thiruvananthapuram Central to New Delhi. The 21 December 2026 service is behind schedule by 45 minutes, " +
    "following the late arrival of pairing train 12626.\n2026 ഡിസംബർ 21 വിവരങ്ങൾ.";
  const parsed = await parseWithFallback(text, model(row, { ...row, number: "12626" }));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.notices.map(n => [n.number, n.change]), [["12625", "+45 min"]]);
  assert.equal((await parseWithFallback(text.replace("ഡിസംബർ 21", "ഡിസംബർ 20"), model(row))).notices.length, 0);
});

test("AI keeps an explicit Malayalam journey date", async () => {
  const malayalam = "Train 12625 തിരുവനന്തപുരം - ന്യൂ ഡൽഹി. 2026 ഡിസംബർ 21 യാത്ര റദ്ദാക്കി.";
  const parsed = await parseWithFallback(malayalam, model({
    ...row, from: "തിരുവനന്തപുരം", to: "ന്യൂ ഡൽഹി", journey: "2026 ഡിസംബർ 21", kind: "cancel", detail: "റദ്ദാക്കി",
  }));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.notices.map(n => [n.number, n.dates, n.status]), [["12625", ["2026-12-21"], "Cancelled"]]);
});

test("AI only publishes the explicitly shortened segment", async () => {
  const text = "Train 12625 from Thiruvananthapuram Central to New Delhi: the 21 December 2026 run will be short-terminated at Agra. " +
    "Agra to New Delhi cancelled.";
  const partial = { ...row, kind: "partial", detail: "Agra to New Delhi", secondary: "Agra" };
  assert.equal((await parseWithFallback(text, model(partial))).notices[0]?.impact, "Agra → New Delhi cancelled");
  assert.equal((await parseWithFallback(text, model({ ...partial, secondary: "New Delhi" }))).notices.length, 0);
  assert.equal((await parseWithFallback(text, model({ ...partial, kind: "cancel", detail: "cancelled", secondary: "" }))).notices.length, 0);
});

test("AI can recover an unfamiliar special and keep the original overnight timetable", async () => {
  const source = "Train 01234 from Kochi to Chennai. The Special starts on 21 December 2026, departing at 10:30 PM.\n" +
    "Stops & timings:\nTrain No. 01234 Kochi to Chennai\nKochi - 10:30 PM\nChennai - 07:15 AM\nAdvance reservation opens on 19 December 2026.";
  const parsed = await parseWithFallback(source, model({
    number: "01234", from: "Kochi", to: "Chennai", journey: row.journey, kind: "special", detail: "10:30 PM", secondary: "",
  }));
  assert.deepEqual(parsed.errors, []);
  assert.deepEqual(parsed.notices[0].stops.at(-1).arrival, { day: 2, time: "07:15" });
});

test("unfamiliar changes can publish grounded excerpts after independent confirmation", async () => {
  const text = "A service renumbering takes effect for both trains.\nEffective from 7 January 2027\n" +
    "Train No. 16200 Mysuru – Mangaluru Express\nThis service will carry number 16202.\n" +
    "Train No. 16201 Mangaluru – Mysuru Express\nThis service will carry number 16203.";
  const first = { number: "16200", from: "Mysuru", to: "Mangaluru", journey: "7 January 2027",
    kind: "other", detail: "This service will carry number 16202.", secondary: "" };
  const second = { ...first, number: "16201", from: "Mangaluru", to: "Mysuru",
    detail: "This service will carry number 16203." };
  const withReview = (rows, approved) => {
    let calls = 0;
    return { run: async () => ({ response: ++calls === 1 ? { trains: rows } : { approved } }) };
  };
  const result = await parseWithFallback(text, withReview([first, second], [0, 1]));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.notices.map(n => [n.number, n.impact, n.status, n.effectiveFrom]), [
    ["16200", first.detail, "Service change", true],
    ["16201", second.detail, "Service change", true],
  ]);
  assert.deepEqual((await parseWithFallback(text, withReview([first, second], [1]))).notices.map(n => n.number), ["16201"]);
  assert.equal((await parseWithFallback(text, withReview([first, second], []))).notices.length, 0);
  assert.equal((await parseWithFallback(text, withReview([{ ...first, detail: second.detail }], [0]))).notices.length, 0);
  assert.equal((await parseWithFallback(text, withReview([{ ...first, journey: "9 January 2027" }], [0]))).notices.length, 0);
});

test("a model quote can include the station after a complete delay duration", async () => {
  const parsed = await parseWithFallback(input, model({ ...row, detail: "45 minutes near Ernakulam" }));
  assert.equal(parsed.notices[0]?.change, "+45 min");
});

test("fallback also receives the date scoped to each train group", async () => {
  const bulletin = "The following services are being renumbered.\nJourney date: 21 December 2026\n" +
    "Train No. 12625 Thiruvananthapuram Central – New Delhi Express\nThis service will carry number 12627.\n" +
    "Journey date: 22 December 2026\n" +
    "Train No. 12626 New Delhi – Thiruvananthapuram Central Express\nThis service will carry number 12628.";
  const first = { ...row, kind: "other", detail: "This service will carry number 12627." };
  const second = { ...first, number: "12626", from: row.to, to: row.from,
    journey: "22 December 2026", detail: "This service will carry number 12628." };
  function provider(secondRow) {
    let calls = 0;
    return { run: async () => ({ response: ++calls === 1 ? { trains: [first, secondRow] } : { approved: [0, 1] } }) };
  }
  const result = await parseWithFallback(bulletin, provider(second));
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.notices.map(n => [n.number, n.dates[0]]), [["12625", "2026-12-21"], ["12626", "2026-12-22"]]);
  const wrong = await parseWithFallback(bulletin, provider({ ...second, journey: first.journey }));
  assert.deepEqual(wrong.notices.map(n => n.number), ["12625"]);
  assert.match(wrong.errors[0], /12626/);
});

test("a local format survives unavailable AI across multiple analysis batches", async () => {
  const grouped = readFileSync(new URL("./fixtures/passenger-cancellations.txt", import.meta.url), "utf8");
  const calls = [];
  const ai = { run: async (_model, body) => {
    const input = JSON.parse(body.messages[1].content);
    calls.push(input.sections.length);
    throw new Error("Free AI quota reached");
  } };
  const result = await parseWithFallback(grouped, ai);
  assert.deepEqual(calls, [10, 6]);
  assert.deepEqual(result.errors, []);
  assert.equal(result.notices.length, 16);
  assert.deepEqual(result.notices.find(n => n.number === "66325").dates, ["2027-01-25"]);
});

test("the model can ground multiple changes in messages without train headings", async () => {
  const one = "Usual travel from Thiruvananthapuram Central to New Delhi via 12625 is delayed by 45 minutes on 21 December 2026.";
  const two = "Passengers booked from New Delhi to Thiruvananthapuram Central via 12626 on 22 December 2026 face a delay of 30 minutes.";
  const bulletin = one + " " + two;
  const results = await parseWithFallback(bulletin, model(
    { ...row, evidence: one },
    { ...row, number: "12626", from: row.to, to: row.from, journey: "22 December 2026", detail: "30 minutes", evidence: two },
  ));
  assert.deepEqual(results.notices.map(n => [n.number, n.dates[0], n.change]), [
    ["12625", "2026-12-21", "+45 min"], ["12626", "2026-12-22", "+30 min"],
  ]);
  const invented = await parseWithFallback(bulletin, model({ ...row, evidence: one.replace("45", "75"), detail: "75 minutes" }));
  assert.equal(invented.notices.length, 0);
});
