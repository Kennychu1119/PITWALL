import { createHmac } from "node:crypto";
import { isIP } from "node:net";
import { isAbsolute, join } from "node:path";
import { maxFeedbackBytes, validateFeedback } from "../../../lib/feedback.ts";
import { acceptFeedback, feedbackRetrySeconds } from "../../../lib/feedback-inbox.ts";
import { acceptPostgresFeedback } from "../../../lib/feedback-postgres.ts";

export const runtime = "nodejs";

function reply(error: string, status: number, headers?: HeadersInit) {
  return Response.json({ error }, { status, headers });
}

class BodyTooLarge extends Error {}

async function readBody(request: Request) {
  const length = request.headers.get("content-length");
  if (length && Number(length) > maxFeedbackBytes) throw new BodyTooLarge();
  if (!request.body) throw new Error("Missing body");
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxFeedbackBytes);
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.byteLength > maxFeedbackBytes) {
        void reader.cancel().catch(() => {});
        throw new BodyTooLarge();
      }
      bytes.set(value, size);
      size += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)));
}

export async function POST(request: Request) {
  const origin = process.env.PITWALL_FEEDBACK_ORIGIN;
  const dir = process.env.PITWALL_FEEDBACK_DIR;
  const secret = process.env.PITWALL_FEEDBACK_RATE_SECRET;
  const nativeDatabase = process.env.PITWALL_NETLIFY_BUILD === "1" ||
    process.env.NETLIFY === "true" || Boolean(process.env.NETLIFY_DB_URL);
  const sqlitePath = !nativeDatabase && dir && isAbsolute(dir) ? join(dir, "pitwall-feedback.sqlite") : null;
  if (!origin || (!nativeDatabase && !sqlitePath) || !secret || secret.length < 32) {
    return reply("The feedback inbox is unavailable. Please try again later.", 503);
  }
  if (request.headers.get("origin") !== origin) return reply("Feedback must be sent from PITWALL.", 403);
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") {
    return reply("Send feedback as JSON.", 415);
  }
  let body: unknown;
  try {
    body = await readBody(request);
  } catch (error) {
    return error instanceof BodyTooLarge
      ? reply("Feedback is too long.", 413)
      : reply("The feedback form could not be read.", 400);
  }
  let input;
  try { input = validateFeedback(body); }
  catch (error) { return reply(error instanceof Error ? error.message : "Invalid feedback.", 400); }

  const proxyAddress = nativeDatabase
    ? request.headers.get("x-nf-client-connection-ip")
    : process.env.PITWALL_FEEDBACK_TRUST_PROXY === "1" ? request.headers.get("x-pitwall-client-ip") : null;
  const address = proxyAddress && isIP(proxyAddress) ? proxyAddress : nativeDatabase ? "unidentified" : "local";
  const client = createHmac("sha256", secret).update(address).digest("hex");
  try {
    const id = sqlitePath
      ? acceptFeedback(sqlitePath, client, input)
      : await acceptPostgresFeedback(client, input);
    if (!id) return reply("Too many submissions. Please try again in a few minutes.", 429, {
      "Retry-After": String(feedbackRetrySeconds),
    });
    return Response.json({ id }, { status: 201 });
  } catch {
    return reply("The feedback inbox is unavailable. Your message was not confirmed.", 503);
  }
}
