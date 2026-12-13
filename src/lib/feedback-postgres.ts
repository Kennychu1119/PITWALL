import { getDatabase } from "@netlify/database";
import { randomUUID } from "node:crypto";
import type { FeedbackInput } from "./feedback.ts";

let database: ReturnType<typeof getDatabase> | undefined;

export async function acceptPostgresFeedback(client: string, input: FeedbackInput) {
  database ??= getDatabase();
  const id = randomUUID();
  const diagnostics = input.diagnostics ? JSON.stringify(input.diagnostics) : null;
  const [result] = await database.sql<{ id: string | null }>`
    SELECT public.pitwall_accept_feedback(
      ${id}::uuid, ${client}::text, ${input.category}::text, ${input.message}::text,
      ${input.rating ?? null}::integer, ${input.email ?? null}::text, ${diagnostics}::jsonb
    ) AS id
  `;
  if (result?.id === null) return null;
  if (result?.id !== id) throw new Error("Feedback receipt was not confirmed.");
  return id;
}
