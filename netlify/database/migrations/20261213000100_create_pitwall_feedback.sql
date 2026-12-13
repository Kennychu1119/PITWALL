CREATE TABLE public.pitwall_feedback (
  id uuid PRIMARY KEY,
  received_at timestamptz NOT NULL,
  product text NOT NULL DEFAULT 'PITWALL' CHECK (product = 'PITWALL'),
  category text NOT NULL CHECK (category IN ('suggestion', 'bug', 'gameplay', 'design', 'other', 'race-rating')),
  message text NOT NULL CHECK (char_length(message) <= 2000),
  rating integer CHECK (rating BETWEEN 1 AND 5),
  email text CHECK (char_length(email) <= 254),
  diagnostics jsonb CHECK (jsonb_typeof(diagnostics) = 'object' AND octet_length(diagnostics::text) <= 8192),
  CHECK (
    (category = 'race-rating' AND message = '' AND rating IS NOT NULL AND email IS NULL AND diagnostics IS NULL)
    OR (category <> 'race-rating' AND char_length(message) > 0)
  )
);

CREATE TABLE public.pitwall_feedback_rate (
  client_hash text NOT NULL CHECK (client_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL
);

CREATE INDEX pitwall_feedback_rate_received ON public.pitwall_feedback_rate (received_at);

CREATE FUNCTION public.pitwall_accept_feedback(
  submission_id uuid, client_key text, feedback_category text, feedback_message text,
  feedback_rating integer, feedback_email text, feedback_diagnostics jsonb
) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY INVOKER
SET search_path TO pg_catalog
SET lock_timeout TO '3s'
AS $$
DECLARE
  accepted_at timestamptz;
  own_count bigint;
  total_count bigint;
BEGIN
  -- The lock covers cleanup, admission and both writes across Function instances.
  -- VOLATILE statements take fresh snapshots after the lock at READ COMMITTED.
  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'PITWALL feedback requires read committed isolation';
  END IF;
  PERFORM pg_advisory_xact_lock(1346982999, 1);
  accepted_at := clock_timestamp();

  DELETE FROM public.pitwall_feedback_rate
    WHERE received_at <= accepted_at - interval '10 minutes';
  SELECT count(*) FILTER (WHERE client_hash = client_key), count(*)
    INTO own_count, total_count FROM public.pitwall_feedback_rate;
  IF own_count >= 5 OR total_count >= 150 THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.pitwall_feedback (id, received_at, category, message, rating, email, diagnostics)
    VALUES (submission_id, accepted_at, feedback_category, feedback_message, feedback_rating, feedback_email, feedback_diagnostics);
  INSERT INTO public.pitwall_feedback_rate (client_hash, received_at) VALUES (client_key, accepted_at);
  RETURN submission_id;
END;
$$;
