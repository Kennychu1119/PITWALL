import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import type { FeedbackInput } from "./feedback.ts";

const windowMs = 10 * 60 * 1000;
export const feedbackRetrySeconds = windowMs / 1000;

export function acceptFeedback(path: string, client: string, input: FeedbackInput, now = Date.now()) {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 1000;
      CREATE TABLE IF NOT EXISTS feedback (
        id TEXT PRIMARY KEY, received INTEGER NOT NULL, product TEXT NOT NULL,
        category TEXT NOT NULL, message TEXT NOT NULL, rating INTEGER, email TEXT, diagnostics TEXT
      );
      CREATE TABLE IF NOT EXISTS feedback_rate (client TEXT NOT NULL, received INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS feedback_rate_received ON feedback_rate (received);
    `);
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare("DELETE FROM feedback_rate WHERE received <= ?").run(now - windowMs);
      const rates = db.prepare(
        "SELECT count(*) AS total, count(CASE WHEN client = ? THEN 1 END) AS own FROM feedback_rate",
      ).get(client);
      if (Number(rates?.own) >= 5 || Number(rates?.total) >= 150) {
        db.exec("ROLLBACK");
        return null;
      }
      const id = randomUUID();
      db.prepare("INSERT INTO feedback VALUES (?, ?, 'PITWALL', ?, ?, ?, ?, ?)").run(
        id, now, input.category, input.message, input.rating ?? null, input.email ?? null,
        input.diagnostics ? JSON.stringify(input.diagnostics) : null,
      );
      db.prepare("INSERT INTO feedback_rate VALUES (?, ?)").run(client, now);
      db.exec("COMMIT");
      return id;
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  } finally {
    db.close();
  }
}
