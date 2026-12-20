import { timingSafeEqual } from "node:crypto";

const archive = "https://sr.indianrailways.gov.in/documents/press-release/view/812";
const releaseBase = "https://sr.indianrailways.gov.in/documents/press-release/preview/";
const maximumBytes = 2 * 1024 * 1024;
const noCache = { "Cache-Control": "no-store" };

export async function GET(request) {
  const token = process.env.RAILWAY_SOURCE_TOKEN;
  const authorization = Buffer.from(request.headers.get("Authorization") ?? "");
  const expected = Buffer.from("Bearer " + token);
  if (!token || authorization.length !== expected.length || !timingSafeEqual(authorization, expected)) {
    return new Response(null, { status: 401, headers: noCache });
  }

  const id = new URL(request.url).searchParams.get("id");
  const url = id === "archive" ? archive : id && /^[0-9]{1,16}$/.test(id) ? releaseBase + id : null;
  if (!url) return new Response("Invalid release ID", { status: 400, headers: noCache });

  try {
    const upstream = await fetch(url, {
      headers: { Accept: "text/html" },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!upstream.ok || !upstream.body || !upstream.headers.get("Content-Type")?.includes("text/html")) {
      await upstream.body?.cancel();
      return new Response("Railway source unavailable", { status: 502, headers: noCache });
    }
    // Keep the response bounded even if the source omits Content-Length or uses compression.
    const reader = upstream.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        return new Response("Railway response too large", { status: 502, headers: noCache });
      }
      chunks.push(value);
    }
    return new Response(Buffer.concat(chunks, size), {
      headers: { ...noCache, "Content-Type": "text/html; charset=utf-8" },
    });
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    return new Response("Railway source unavailable", { status: timedOut ? 504 : 502, headers: noCache });
  }
}
