import test from "node:test";
import assert from "node:assert/strict";
import { logEmbeds } from "../src/worker/log.ts";

const timestamp = "2026-12-18T08:00:00.000Z";
const event = (i, detail = {}) => ({
  action: "Published", id: "event-" + i,
  item: {
    number: "12" + String(i).padStart(3, "0"), name: "Test Express",
    status: "Delayed", from: "Coimbatore Jn", to: "Shoranur Jn",
    change: "+30 min", impact: "Planned delay en route", dates: ["2026-12-19"], ...detail,
  },
});

function length(embed) {
  return embed.author.name.length + embed.title.length + (embed.description?.length ?? 0) +
    embed.fields.reduce((sum, field) => sum + field.name.length + field.value.length, 0);
}

test("Discord log batches honor both the count and combined text limit", () => {
  const short = logEmbeds(Array.from({ length: 23 }, (_, i) => event(i)), timestamp);
  assert.deepEqual(short.map(message => message.length), [10, 10, 3]);
  const long = logEmbeds(Array.from({ length: 23 }, (_, i) => event(i, {
    impact: "s".repeat(3000), reason: "r".repeat(3000),
  })), timestamp);
  assert.equal(long.flat().length, 23);
  assert.ok(long.every(message => message.length < 10 && message.reduce((sum, embed) => sum + length(embed), 0) <= 6000));
  assert.ok(long.flat().every(embed => embed.fields.every(field => field.value.length <= 1024)));
});

test("large cancellation groups keep each train and link within Discord's limits", () => {
  const cancellations = Array.from({ length: 50 }, (_, i) => event(i, {
    status: "Cancelled", change: "Full route", impact: "Service cancelled",
    from: "F".repeat(125), to: "T".repeat(125),
  }));
  const groups = logEmbeds(cancellations, timestamp);
  assert.ok(groups.flat().length > 1);
  for (const message of groups) {
    assert.ok(message.reduce((sum, embed) => sum + length(embed), 0) <= 6000);
    assert.ok(message.every(embed => embed.description.length <= 4096));
  }
  const rows = groups.flatMap(message => message.flatMap(embed => embed.description.split("\n")));
  assert.equal(rows.length, 50);
  assert.ok(rows.every((row, i) => row.includes("/notices/event-" + i + ")")));
});
