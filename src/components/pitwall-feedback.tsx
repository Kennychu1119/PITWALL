"use client";

import { CheckCircle2, MessageSquareText, Send, Star, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { feedbackCategories, maxFeedbackMessage, type DiagnosticContext } from "@/lib/feedback";
import styles from "./pitwall-feedback.module.css";

type RaceContext = Omit<DiagnosticContext, "appVersion" | "device">;

export function FeedbackAction({ label = "Feedback", floating = false, context, onVisibilityChange }: {
  label?: string;
  floating?: boolean;
  context?: RaceContext;
  onVisibilityChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  function visibility(next: boolean) {
    setOpen(next);
    onVisibilityChange?.(next);
  }
  return <>
    <button type="button" className={floating ? styles.floating : styles.entry}
      onClick={() => visibility(true)}>
      <MessageSquareText size={16} aria-hidden="true" />{label}
    </button>
    {open && createPortal(<FeedbackDialog context={context} close={() => visibility(false)} />, document.body)}
  </>;
}

function FeedbackStars({ rating, choose, disabled }: {
  rating: number;
  choose: (value: number) => void;
  disabled?: boolean;
}) {
  return <div>
    {[1, 2, 3, 4, 5].map(value =>
      <button type="button" key={value} aria-label={`Rate ${value} out of 5`}
        aria-pressed={rating === value} data-filled={value <= rating}
        disabled={disabled} onClick={() => choose(value)}><Star size={21} aria-hidden="true" /></button>)}
  </div>;
}

export function RaceRating({ onDismiss }: { onDismiss: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pending = useRef<AbortController | null>(null);
  const title = useId();
  const [rating, setRating] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => { pending.current?.abort(); };
  }, []);

  async function rate(value: number) {
    if (pending.current) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    pending.current = controller;
    setRating(value);
    setSubmitting(true);
    setError("");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ kind: "race-rating", rating: value }),
      });
      const body = await response.json();
      if (response.status !== 201 || typeof body?.id !== "string") {
        throw new Error(typeof body?.error === "string" ? body.error : "Rating receipt unavailable.");
      }
      if (ref.current?.open) ref.current.close();
    } catch (cause) {
      if (ref.current?.open) {
        setError(controller.signal.aborted ? "Rating receipt could not be confirmed."
          : cause instanceof Error && cause.name === "Error" ? cause.message : "Rating could not be saved.");
      }
    } finally {
      window.clearTimeout(timeout);
      pending.current = null;
      if (ref.current?.open) setSubmitting(false);
    }
  }

  return createPortal(
    <dialog ref={ref} className={`${styles.dialog} ${styles.ratingOnly}`} aria-labelledby={title}
      onCancel={event => event.stopPropagation()}
      onClose={event => { event.stopPropagation(); onDismiss(); }}>
      <h2 id={title}>How was this race?</h2>
      <div className={styles.rating}><FeedbackStars rating={rating} choose={rate} disabled={submitting} /></div>
      {submitting && <p role="status">Saving rating…</p>}
      {error && <p className={styles.error} role="alert">{error}</p>}
      <button type="button" className={styles.skipRating} onClick={() => ref.current?.close()}>Skip</button>
    </dialog>,
    document.body,
  );
}

function FeedbackDialog({ close, context }: { close: () => void; context?: RaceContext }) {
  const ref = useRef<HTMLDialogElement>(null);
  const done = useRef<HTMLButtonElement>(null);
  const pending = useRef<AbortController | null>(null);
  const title = useId(), description = useId();
  const [rating, setRating] = useState(0);
  const [status, setStatus] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    // Closing during Strict Mode cleanup queues a close event after the dialog reopens.
    // On unmount, removing the dialog from the DOM clears the modal.
    return () => { pending.current?.abort(); };
  }, []);
  useEffect(() => { if (status === "sent") done.current?.focus(); }, [status]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending.current) return;
    const form = new FormData(event.currentTarget);
    const message = String(form.get("message") ?? "").trim();
    if (!message) { setError("Enter a feedback message."); return; }
    const email = String(form.get("email") ?? "").trim();
    const controller = new AbortController();
    pending.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 12000);
    setError("");
    setStatus("sending");
    try {
      const result = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          category: form.get("category"),
          website: form.get("website"),
          message,
          ...(rating ? { rating } : {}),
          ...(email ? { email } : {}),
          ...(form.has("diagnostics") ? {
            diagnostics: {
              appVersion: "1.0",
              device: window.matchMedia("(pointer: coarse)").matches ? "mobile" : "desktop",
              ...context,
            },
          } : {}),
        }),
      });
      const body = await result.json();
      if (result.status !== 201 || typeof body?.id !== "string") {
        throw new Error(typeof body?.error === "string" ? body.error : "The inbox did not confirm your submission.");
      }
      setStatus("sent");
    } catch (cause) {
      if (ref.current?.open) {
        setStatus("idle");
        setError(controller.signal.aborted ? "The request timed out. Receipt could not be confirmed."
          : cause instanceof Error && cause.name === "Error" ? cause.message : "Feedback could not be sent. Please try again.");
      }
    } finally {
      window.clearTimeout(timeout);
      pending.current = null;
    }
  }

  return <dialog ref={ref} className={styles.dialog} aria-labelledby={title} aria-describedby={description}
    onCancel={event => event.stopPropagation()}
    onClose={event => { event.stopPropagation(); close(); }}>
    <header className={styles.header}>
      <div>
        <span className={styles.kicker}><MessageSquareText size={14} aria-hidden="true" /> PITWALL FEEDBACK</span>
        <h2 id={title}>{status === "sent" ? "Feedback received." : "Share feedback."}</h2>
      </div>
      <button type="button" aria-label="Close feedback" className={styles.close}
        onClick={() => ref.current?.close()}><X size={20} /></button>
    </header>
    {status === "sent" ? <div className={styles.success}>
      <p id={description} role="status"><CheckCircle2 size={20} aria-hidden="true" /> Your message was saved to the PITWALL inbox.</p>
      <button ref={done} type="button" className={styles.submit} onClick={() => ref.current?.close()}>Done</button>
    </div> : <>
      <p id={description} className={styles.intro}>What should we improve for your next race?</p>
      <form onSubmit={submit} className={styles.form}>
        <fieldset className={styles.rating} disabled={status === "sending"}>
          <legend>Experience rating <small>Optional</small></legend>
          <FeedbackStars rating={rating} choose={value => setRating(value === rating ? 0 : value)} />
        </fieldset>
        <label>Feedback category
          <select name="category" defaultValue="suggestion" disabled={status === "sending"}>
            {Object.entries(feedbackCategories).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        </label>
        <label>Message
          <textarea name="message" required rows={4} maxLength={maxFeedbackMessage}
            placeholder="Tell us what happened or what you would change." readOnly={status === "sending"} />
        </label>
        <label><span>Contact email <small>Optional</small></span>
          <input name="email" type="email" autoComplete="email" maxLength={254} readOnly={status === "sending"} />
        </label>
        <div hidden aria-hidden="true"><label>Website<input name="website" tabIndex={-1} autoComplete="off" /></label></div>
        <label className={styles.consent}>
          <input type="checkbox" name="diagnostics" disabled={status === "sending"} />
          <span>Include diagnostic context
            <small>{context?.engine
              ? "App and engine version, circuit, race settings, lap and device category."
              : "App version and device category."} Saves and replay history stay local.</small>
          </span>
        </label>
        {error && <p className={styles.error} role="alert">{error}</p>}
        <button className={styles.submit} type="submit" disabled={status === "sending"}>
          <Send size={15} aria-hidden="true" /> {status === "sending" ? "Sending…" : "Send feedback"}
        </button>
      </form>
    </>}
  </dialog>;
}
