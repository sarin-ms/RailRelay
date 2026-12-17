import assert from "node:assert/strict";
import test from "node:test";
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

test("usual notices, corrections and missing dates don't use inference", async () => {
  let calls = 0;
  const ai = { run: async () => { calls++; return {}; } };
  const plain = "Train No. 12345 Kochi – Patna Express\nJourney dates: 20 December 2026\nDelayed by 40 minutes.";
  assert.equal((await parseWithFallback(plain, ai)).notices.length, 1);
  for (const text of [input.replace(row.journey, "tomorrow"), input + " Read more", "Withdrawn " + input,
    "PNR 1234567890 " + input, input.replace("should expect", "should not expect")]) {
    assert.equal((await parseWithFallback(text, ai)).notices.length, 0);
  }
  assert.equal(calls, 0);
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
