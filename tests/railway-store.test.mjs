import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import test from "node:test";
import { railwayStatements, releaseUrl } from "../src/worker/railway-store.ts";
import { noticeInsert } from "../src/worker/publish.ts";

test("official imports are repeatable, respect moderation and only count newly attributed notices", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of ["0001_notices", "0002_railway_imports"]) {
    db.exec(readFileSync("migrations/" + file + ".sql", "utf8"));
  }
  function run({ sql, args }) {
    db.prepare(sql).run(Object.fromEntries(args.map((arg, i) => ["?" + (i + 1), arg])));
  }
  function importRelease(id, notices, review = false) {
    railwayStatements(id, "2026-12-17", notices, review).forEach(run);
    const { outcome, notice_count } = db.prepare("SELECT * FROM railway_imports WHERE id = ?").get(id);
    return [outcome, notice_count];
  }
  const item = { number: "06265", dates: ["2026-12-21", "2026-12-28"], status: "Special" };
  const other = { ...item, number: "06266" };
  run(noticeInsert(other, "old", "https://example.org", "discord"));
  assert.deepEqual(importRelease("1", [item, other]), ["review", 1]);
  assert.deepEqual(importRelease("1", [item]), ["imported", 1]);
  assert.equal(db.prepare("SELECT count(*) AS n FROM notices").get().n, 2);
  assert.equal(db.prepare("SELECT source FROM notices WHERE train = '06265'").get().source, releaseUrl("1"));
  assert.deepEqual(importRelease("2", [{ ...item, status: "Cancelled" }]), ["review", 0]);
  assert.deepEqual(importRelease("3", [{ ...item, dates: ["2026-12-22"] }]), ["imported", 1]);
  assert.deepEqual(importRelease("4", []), ["no-updates", 0]);
  assert.deepEqual(importRelease("5", [], true), ["review", 0]);
  db.exec("UPDATE notices SET withdrawn = '2026-12-18' WHERE id = 'old'");
  assert.deepEqual(importRelease("6", [other]), ["review", 0]);
  run(noticeInsert(other, "replacement", "https://example.org", "discord"));
  assert.equal(db.prepare("SELECT id FROM notices WHERE train = '06266' AND withdrawn IS NULL").get().id, "replacement");
  assert.throws(() => releaseUrl("../other"));
});
