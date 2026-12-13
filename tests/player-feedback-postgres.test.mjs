import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getDatabase } from "@netlify/database";
import { POST } from "../src/app/api/feedback/route.ts";

const testUrl = process.env.PITWALL_TEST_POSTGRES_URL;

test("native feedback commits receipts and enforces shared limits on PostgreSQL", { skip: !testUrl }, async () => {
  const location = new URL(testUrl);
  assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(location.hostname));
  assert.equal(location.pathname, "/pitwall_feedback_test");
  const directory = await mkdtemp(join(tmpdir(), "pitwall-feedback-no-fallback-"));
  const origin = "https://pitwall.example.test";
  const config = {
    NETLIFY: "true",
    PITWALL_FEEDBACK_DIR: directory,
    PITWALL_FEEDBACK_TRUST_PROXY: "1",
    PITWALL_FEEDBACK_ORIGIN: origin,
    PITWALL_FEEDBACK_RATE_SECRET: "isolated-test-rate-secret-for-fixture-use",
  };
  const previous = Object.fromEntries([...Object.keys(config), "NETLIFY_DB_URL", "NETLIFY_DB_DRIVER"]
    .map(key => [key, process.env[key]]));
  Object.assign(process.env, config);
  delete process.env.NETLIFY_DB_DRIVER;
  delete process.env.NETLIFY_DB_URL;
  const send = (body, ip, proxyIp = "192.0.2.1") => POST(new Request(origin + "/api/feedback", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json", "x-nf-client-connection-ip": ip, "x-pitwall-client-ip": proxyIp },
    body: JSON.stringify(body),
  }));
  const rating = { kind: "race-rating", rating: 5 };
  const { pool } = getDatabase({ connectionString: testUrl });
  try {
    assert.equal((await send(rating, "192.0.2.2")).status, 503);
    process.env.NETLIFY_DB_URL = testUrl;
    assert.equal((await send(rating, "192.0.2.2")).status, 503);
    assert.deepEqual(await readdir(directory), []);
    const migration = new URL("../netlify/database/migrations/20261213000100_create_pitwall_feedback.sql", import.meta.url);
    await pool.query(await readFile(migration, "utf8"));

    const { rows: [server] } = await pool.query("SELECT current_setting('server_version') AS version");
    assert.ok(server.version);
    const message = "An apostrophe's stored verbatim.";
    const diagnostics = { appVersion: "1.0", device: "desktop" };
    const text = { category: "bug", message, diagnostics };
    assert.equal((await send({ ...text, website: "bot" }, "192.0.2.3")).status, 400);
    assert.equal((await send({ ...text, diagnostics: { cookies: "private" } }, "192.0.2.3")).status, 400);
    const first = await send(text, "192.0.2.3");
    assert.equal(first.status, 201);
    const { id } = await first.json();
    const { rows: [record] } = await pool.query("SELECT message, diagnostics FROM public.pitwall_feedback WHERE id = $1", [id]);
    assert.deepEqual(record, { message, diagnostics });

    const concurrent = await Promise.all(Array.from({ length: 14 }, (_, i) => send(rating, "192.0.2.3", `198.51.100.${i + 1}`)));
    assert.equal(concurrent.filter(response => response.status === 201).length, 4);
    assert.equal(concurrent.filter(response => response.status === 429 && response.headers.get("Retry-After") === "600").length, 10);
    const { id: ratingId } = await concurrent.find(response => response.status === 201).json();
    const { rows: [stars] } = await pool.query("SELECT rating, email, diagnostics FROM public.pitwall_feedback WHERE id = $1", [ratingId]);
    assert.deepEqual(stars, { rating: 5, email: null, diagnostics: null });

    const global = await Promise.all(Array.from({ length: 160 }, (_, i) => send(rating, `198.51.100.${i + 1}`)));
    assert.equal(global.filter(response => response.status === 201).length, 145);
    assert.equal(global.filter(response => response.status === 429).length, 15);
    await pool.query("UPDATE public.pitwall_feedback_rate SET received_at = now() - interval '11 minutes'");
    assert.equal((await send(rating, "192.0.2.3")).status, 201);
    const counts = async () => (await pool.query(`
      SELECT (SELECT count(*)::int FROM public.pitwall_feedback) AS feedback,
             (SELECT count(*)::int FROM public.pitwall_feedback_rate) AS rate
    `)).rows[0];
    assert.deepEqual(await counts(), { feedback: 151, rate: 1 });
    // Fail on the second write and confirm the inserted feedback row rolls back.
    await assert.rejects(pool.query(`SELECT public.pitwall_accept_feedback($1, 'invalid hash',
      'race-rating', '', 5, NULL, NULL)`, [randomUUID()]), { code: "23514" });
    assert.deepEqual(await counts(), { feedback: 151, rate: 1 });
  } finally {
    await pool.end();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
