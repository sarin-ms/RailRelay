import assert from "node:assert/strict";
import test from "node:test";
import { GET } from "../api/railway-source.mjs";

test("railway relay authenticates clients and only fetches official railway documents", async t => {
  const previous = process.env.RAILWAY_SOURCE_TOKEN;
  process.env.RAILWAY_SOURCE_TOKEN = "test-secret";
  t.after(() => {
    if (previous === undefined) delete process.env.RAILWAY_SOURCE_TOKEN;
    else process.env.RAILWAY_SOURCE_TOKEN = previous;
  });
  const fetcher = t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.redirect, "error");
    const upstream = new URL(url);
    assert.equal(upstream.origin, "https://sr.indianrailways.gov.in");
    const html = upstream.pathname.endsWith("/1253") ? "x".repeat(2 * 1024 * 1024 + 1) : "<p>Railway bulletin</p>";
    return new Response(html, { headers: { "Content-Type": "text/html" } });
  });
  function request(id, authorization = "Bearer test-secret") {
    const url = new URL("https://rail-relay-tau.vercel.app/api/railway-source");
    url.searchParams.set("id", id);
    return GET(new Request(url, { headers: { Authorization: authorization } }));
  }
  assert.equal((await request("archive", "Bearer test-secré")).status, 401);
  assert.equal((await request("https://example.com")).status, 400);
  assert.equal(fetcher.mock.callCount(), 0);
  const archive = await request("archive");
  assert.equal(await archive.text(), "<p>Railway bulletin</p>");
  assert.equal(archive.headers.get("Cache-Control"), "no-store");
  const oversized = await request("1253");
  assert.equal(oversized.status, 502);
  assert.deepEqual(fetcher.mock.calls.map(call => call.arguments[0]), [
    "https://sr.indianrailways.gov.in/documents/press-release/view/812",
    "https://sr.indianrailways.gov.in/documents/press-release/preview/1253",
  ]);
});
