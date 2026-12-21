import { maxBulletinLength } from "../shared/notice.ts";
import { logChanges, type NoticeEvent } from "./log.ts";
import { publish, withdraw, type NoticeSubmission } from "./publish.ts";

interface Interaction {
  type: number;
  id: string;
  application_id: string;
  guild_id?: string;
  member?: { user: { id: string } };
  token: string;
  data: {
    name?: string;
    custom_id?: string;
    components?: { component: { custom_id: string; value: string } }[];
    options?: { name: string; value: string }[];
    resolved?: { attachments?: Record<string, { filename: string; size: number; url: string }> };
  };
}

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g)!, value => Number.parseInt(value, 16));
}

async function verified(request: Request, raw: string, publicKey: string) {
  const signature = request.headers.get("X-Signature-Ed25519") ?? "";
  const timestamp = request.headers.get("X-Signature-Timestamp") ?? "";
  if (!/^[a-f0-9]{128}$/i.test(signature) || !/^\d{10}$/.test(timestamp)) return false;
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return false;
  const key = await crypto.subtle.importKey("raw", bytes(publicKey), "Ed25519", false, ["verify"]);
  return crypto.subtle.verify("Ed25519", key, bytes(signature), new TextEncoder().encode(timestamp + raw));
}

function message(content: string) {
  const text = content.length <= 2000 ? content : content.slice(0, 1920) +
    "\nReply shortened. Check the feed for all entries.";
  return { content: text, allowed_mentions: { parse: [] } };
}

function reply(content: string) {
  return Response.json({ type: 4, data: { ...message(content), flags: 64 } });
}

function noticeForm() {
  return Response.json({
    type: 9,
    data: {
      custom_id: "railrelay-notice",
      title: "Publish to RailRelay",
      components: [
        {
          type: 18, label: "Full railway notice",
          description: "Include the train numbers, journey dates and changes.",
          component: { type: 4, custom_id: "notice", style: 2, max_length: 4000, required: true },
        },
        {
          type: 18, label: "Source link",
          component: { type: 4, custom_id: "source", style: 1, max_length: 500, required: false },
        },
      ],
    },
  });
}

interface DiscordResult {
  content: string;
  submission?: NoticeSubmission;
}

async function processAction(input: Interaction, env: Env, origin: string, events: NoticeEvent[]): Promise<DiscordResult> {
  const db = env.DB;
  const data = input.data;
  const option = (name: string) => data.options?.find(item => item.name === name)?.value ?? "";
  let submission: NoticeSubmission | undefined;
  try {
    if (input.type === 2 && data.name === "withdraw") {
      return { content: await withdraw(db, option("id"), events) };
    }
    let text: string;
    let source: string;
    if (input.type === 5) {
      const field = (name: string) => data.components?.find(row => row.component.custom_id === name)?.component.value ?? "";
      text = field("notice");
      source = field("source");
    } else {
      const file = data.resolved?.attachments?.[option("file")];
      if (!file || file.size > maxBulletinLength || !file.filename.toLowerCase().endsWith(".txt")) {
        return { content: "Please use a UTF-8 .txt file of up to 32 KB." };
      }
      const url = new URL(file.url);
      if (url.origin !== "https://cdn.discordapp.com") return { content: "Attach the text file directly in Discord." };
      const response = await fetch(url, { redirect: "manual", signal: AbortSignal.timeout(10000) });
      if (!response.ok) return { content: "Couldn’t read that attachment. Please reattach it." };
      text = await response.text();
      if (text.length > maxBulletinLength) return { content: "Split this notice into smaller files." };
      source = option("source");
    }
    submission = { text, source, notices: [], errors: [] };
    const content = await publish(db, input.id, submission, origin, events, env.AI);
    return { content, submission };
  } catch (error) {
    console.error(JSON.stringify({ message: "Notice import failed", interaction: input.id,
      type: error instanceof Error ? error.name : "Unknown" }));
    const content = "Import failed. Check the feed and resubmit the notice.";
    submission?.errors.push(content);
    return { content, submission };
  }
}

async function finish(input: Interaction, result: Promise<DiscordResult>) {
  const { content, submission } = await result;
  const endpoint = "https://discord.com/api/v10/webhooks/" + input.application_id + "/" +
    encodeURIComponent(input.token) + "/messages/@original";
  const headers = new Headers({ "User-Agent": "DiscordBot (https://github.com/sarin-ms/RailRelay, 0.1.0)" });
  let body: string | FormData;
  if (submission) {
    const filename = "railrelay-notice.json";
    const form = new FormData();
    form.set("payload_json", JSON.stringify({ ...message(content), attachments: [{ id: 0, filename }] }));
    const data = JSON.stringify({ schemaVersion: 1, ...submission, result: content }, null, 2) + "\n";
    form.set("files[0]", new Blob([data], { type: "application/json" }), filename);
    body = form;
  } else {
    headers.set("Content-Type", "application/json");
    body = JSON.stringify(message(content));
  }
  let status: number | undefined;

  // Give Discord time to create the original response after the defer.
  for (const delay of [250, 500, 1000]) {
    await new Promise(resolve => setTimeout(resolve, delay));
    try {
      const response = await fetch(endpoint, {
        method: "PATCH",
        headers,
        body,
        signal: AbortSignal.timeout(3500),
      });
      if (response.ok) return;
      status = response.status;
      if (submission && typeof body !== "string" && (status === 400 || status === 413)) {
        headers.set("Content-Type", "application/json");
        body = JSON.stringify(message(content + "\nDiscord couldn’t attach the JSON export."));
        continue;
      }
      if (status !== 404 && status < 500) break;
    } catch {
      status = undefined;
    }
  }
  console.error(JSON.stringify({ message: "Discord reply failed", interaction: input.id, status }));
}

export async function discord(request: Request, env: Env, ctx: ExecutionContext) {
  if (!/^[a-f0-9]{64}$/i.test(env.DISCORD_PUBLIC_KEY ?? "")) {
    return new Response("Discord is not configured", { status: 503 });
  }
  if (Number(request.headers.get("Content-Length")) > 131072) return new Response(null, { status: 413 });
  if (!request.headers.has("X-Signature-Ed25519")) return new Response(null, { status: 401 });
  const raw = await request.text();
  if (!await verified(request, raw, env.DISCORD_PUBLIC_KEY)) return new Response(null, { status: 401 });
  const input = JSON.parse(raw) as Interaction;
  if (input.type === 1) return Response.json({ type: 1 });
  const contributors = env.DISCORD_CONTRIBUTORS?.split(",").map(id => id.trim());
  if (!env.DISCORD_GUILD_ID || input.guild_id !== env.DISCORD_GUILD_ID ||
      !input.member?.user.id || !contributors?.includes(input.member.user.id)) {
    return reply("Only configured RailRelay contributors can publish here.");
  }
  if (input.type === 2 && input.data.name === "notice") {
    if (!input.data.options?.some(option => option.name === "file")) return noticeForm();
  } else if (!(input.type === 2 && input.data.name === "withdraw") &&
             !(input.type === 5 && input.data.custom_id === "railrelay-notice")) {
    return reply("Use /notice to publish a railway update.");
  }
  const events: NoticeEvent[] = [];
  const result = processAction(input, env, new URL(request.url).origin, events);
  // Discord's interaction deadline must never depend on channel delivery.
  ctx.waitUntil(result.then(() => logChanges(env, events)));

  // The deferred response lets the bot attach the export through Discord's webhook API.
  if (input.type === 5 || input.data.name === "notice") {
    ctx.waitUntil(finish(input, result));
    return Response.json({ type: 5, data: { flags: 64 } });
  }

  // Keep the immediate reply for quick withdrawals.
  let timeout: ReturnType<typeof setTimeout> | null = null;
  const deadline = new Promise<undefined>(resolve => {
    timeout = setTimeout(() => resolve(undefined), 1800);
  });
  const completed = await Promise.race([result, deadline]);
  clearTimeout(timeout);
  if (completed) return reply(completed.content);

  ctx.waitUntil(finish(input, result));
  return Response.json({ type: 5, data: { flags: 64 } });
}
