import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { POST } from "../src/app/api/feedback/route.ts";

test("feedback acknowledges only persisted submissions and refuses invalid, spam and excess traffic", async () => {
  const dir = await mkdtemp(join(tmpdir(), "pitwall-feedback-"));
  const origin = "http://127.0.0.1:3045";
  const env = {
    PITWALL_FEEDBACK_DIR: dir,
    PITWALL_FEEDBACK_ORIGIN: origin,
    PITWALL_FEEDBACK_RATE_SECRET: "isolated-test-rate-secret-for-fixture-use",
    PITWALL_FEEDBACK_TRUST_PROXY: "0",
  };
  const previous = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  Object.assign(process.env, env);
  const send = (body, from = origin) => POST(new Request(origin + "/api/feedback", {
    method: "POST",
    headers: { Origin: from, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }));
  const input = { category: "gameplay", message: "The field felt competitive.", rating: 4 };
  try {
    assert.equal((await send(input, "https://example.com")).status, 403);
    assert.equal((await send({ ...input, message: " " })).status, 400);
    assert.equal((await send({ ...input, rating: 6 })).status, 400);
    assert.equal((await send({ ...input, email: "invalid" })).status, 400);
    assert.equal((await send({ ...input, diagnostics: { browserLog: [] } })).status, 400);
    assert.equal((await send({ ...input, website: "bot" })).status, 400);
    assert.equal((await send({ kind: "race-rating", rating: 0 })).status, 400);
    assert.equal((await send({ kind: "race-rating", rating: "5" })).status, 400);
    assert.equal((await send({ kind: "race-rating", rating: 5, email: "qa@example.test" })).status, 400);
    assert.equal((await send({ ...input, message: "é".repeat(4500) })).status, 413);
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(5000));
        controller.enqueue(new Uint8Array(5000));
        controller.close();
      },
    });
    assert.equal((await POST(new Request(origin + "/api/feedback", {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: stream, duplex: "half",
    }))).status, 413);

    const first = await send(input);
    assert.equal(first.status, 201);
    const { id } = await first.json();
    assert.equal((await send({ ...input, diagnostics: {
      appVersion: "1.0", device: "desktop", engine: "candidate", circuit: "Monza", lap: 8, laps: 8,
    } })).status, 201);
    const rating = await send({ kind: "race-rating", rating: 5 });
    assert.equal(rating.status, 201);
    const ratingId = (await rating.json()).id;
    for (let i = 0; i < 2; i++) assert.equal((await send({ ...input, message: `Suggestion ${i}` })).status, 201);
    const limited = await send(input);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers.get("Retry-After"), "600");
    const db = new DatabaseSync(join(dir, "pitwall-feedback.sqlite"), { readOnly: true });
    try {
      const row = db.prepare("SELECT * FROM feedback WHERE id = ?").get(id);
      assert.equal(row.product, "PITWALL");
      assert.equal(row.message, input.message);
      assert.equal(row.diagnostics, null);
      assert.equal(row.email, null);
      const raceRow = db.prepare("SELECT * FROM feedback WHERE id = ?").get(ratingId);
      assert.equal(raceRow.category, "race-rating");
      assert.equal(raceRow.rating, 5);
      assert.equal(raceRow.message, "");
      assert.equal(raceRow.email, null);
      assert.equal(raceRow.diagnostics, null);
      assert.equal(db.prepare("SELECT count(*) AS total FROM feedback").get().total, 5);
    } finally { db.close(); }

    process.env.PITWALL_FEEDBACK_DIR = join(dir, "missing");
    assert.equal((await send(input)).status, 503);
    delete process.env.PITWALL_FEEDBACK_DIR;
    assert.equal((await send(input)).status, 503);
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  }
});
