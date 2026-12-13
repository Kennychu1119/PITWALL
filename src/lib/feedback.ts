export const feedbackCategories = {
  suggestion: "Feature suggestion",
  bug: "Bug report",
  gameplay: "Gameplay and race balance",
  design: "Design and user experience",
  other: "Other feedback",
} as const;
export const maxFeedbackMessage = 2000;
export const maxFeedbackBytes = 8192;

export type DiagnosticContext = {
  appVersion: string;
  device: "desktop" | "mobile";
  engine?: string;
  circuit?: string;
  laps?: number;
  lap?: number;
  event?: string;
  tyres?: string;
};
export type FeedbackInput = {
  category: keyof typeof feedbackCategories | "race-rating";
  rating?: number;
  message: string;
  email?: string;
  diagnostics?: DiagnosticContext;
};

const invalid = (message: string): never => { throw new Error(message); };

function fields(value: unknown, allowed: string[]) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) return invalid("Invalid feedback fields.");
  return value as Record<string, unknown>;
}

function shortText(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f]/.test(value)) {
    return invalid("Invalid diagnostic context.");
  }
  return value.trim();
}

function integer(value: unknown, max: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
    return invalid("Invalid numeric feedback field.");
  }
  return value;
}

export function validateFeedback(value: unknown): FeedbackInput {
  const raw = fields(value, ["kind", "category", "rating", "message", "email", "diagnostics", "website"]);
  if (raw.kind === "race-rating") {
    fields(raw, ["kind", "rating"]);
    return { category: "race-rating", rating: integer(raw.rating, 5), message: "" };
  }
  if (Object.hasOwn(raw, "kind")) return invalid("Invalid feedback fields.");
  if (raw.website !== undefined && raw.website !== "") return invalid("Feedback could not be accepted.");
  const { category, message, email, diagnostics } = raw;
  if (typeof category !== "string" || !Object.hasOwn(feedbackCategories, category)) return invalid("Choose a feedback category.");
  if (typeof message !== "string" || !message.trim() || message.length > maxFeedbackMessage) {
    return invalid("Enter a feedback message of up to 2,000 characters.");
  }
  if (email !== undefined && (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()))) {
    return invalid("Enter a valid email address or leave it blank.");
  }
  let context: DiagnosticContext | undefined;
  if (diagnostics !== undefined) {
    const data = fields(diagnostics, ["appVersion", "device", "engine", "circuit", "laps", "lap", "event", "tyres"]);
    if (data.device !== "desktop" && data.device !== "mobile") return invalid("Invalid device category.");
    context = {
      appVersion: shortText(data.appVersion, 40),
      device: data.device,
      ...(data.engine === undefined ? {} : { engine: shortText(data.engine, 100) }),
      ...(data.circuit === undefined ? {} : { circuit: shortText(data.circuit, 50) }),
      ...(data.laps === undefined ? {} : { laps: integer(data.laps, 100) }),
      ...(data.lap === undefined ? {} : { lap: integer(data.lap, 100) }),
      ...(data.event === undefined ? {} : { event: shortText(data.event, 50) }),
      ...(data.tyres === undefined ? {} : { tyres: shortText(data.tyres, 40) }),
    };
    if (context.lap && context.laps && context.lap > context.laps) return invalid("Invalid race lap.");
  }
  return {
    category: category as keyof typeof feedbackCategories,
    message: message.trim(),
    ...(raw.rating === undefined ? {} : { rating: integer(raw.rating, 5) }),
    ...(typeof email === "string" ? { email: email.trim() } : {}),
    ...(context ? { diagnostics: context } : {}),
  };
}
