-- Returning visitor PIN (replaces the SMS code step of the returning-visitor flow).
-- Idempotent; NOT applied automatically. Run after migrations 10 and 17.
--
-- returning_visitor_pins   one salted bcrypt hash per mobile number, bound to the single
--                          pre-registration ("anchor") created by the submission that set it.
--                          Saved details are loaded ONLY from that anchor row.
-- returning_pin_attempts   brute-force counters keyed by an HMAC of the submitted number, kept for
--                          EVERY submitted number (with or without a PIN) so a lock never reveals
--                          whether a number exists.
-- All access is through the server's service-role connection; anon/authenticated get nothing.
BEGIN;

CREATE TABLE IF NOT EXISTS public.returning_visitor_pins (
  contact_number text PRIMARY KEY CHECK (contact_number ~ '^09[0-9]{9}$'),
  pin_hash text NOT NULL,
  anchor_pre_registration_id uuid NOT NULL REFERENCES public.pre_registrations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_returning_pins_anchor
  ON public.returning_visitor_pins (anchor_pre_registration_id);

CREATE TABLE IF NOT EXISTS public.returning_pin_attempts (
  key_hash char(64) PRIMARY KEY CHECK (key_hash ~ '^[a-f0-9]{64}$'),
  failed_attempts integer NOT NULL DEFAULT 0 CHECK (failed_attempts >= 0),
  lock_count integer NOT NULL DEFAULT 0 CHECK (lock_count >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.returning_visitor_pins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.returning_pin_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.returning_visitor_pins FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.returning_pin_attempts FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.returning_visitor_pins TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.returning_pin_attempts TO service_role;

-- Lock length after the Nth lock cycle: 15 min, 30 min, 1 h, then 24 h (cap).
CREATE OR REPLACE FUNCTION public.returning_pin_lock_seconds(p_lock_count integer)
RETURNS integer LANGUAGE sql IMMUTABLE SET search_path = ''
AS $lockseconds$
  SELECT CASE WHEN p_lock_count <= 1 THEN 900 WHEN p_lock_count = 2 THEN 1800
              WHEN p_lock_count = 3 THEN 3600 ELSE 86400 END;
$lockseconds$;

-- Reserves one attempt BEFORE the PIN is compared, under a row lock, so parallel guesses cannot
-- exceed the allowance. Returns 0 when the attempt may proceed, otherwise the seconds left locked.
CREATE OR REPLACE FUNCTION public.returning_pin_begin_attempt(p_key_hash varchar)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $beginattempt$
DECLARE
  r public.returning_pin_attempts%ROWTYPE;
  new_count integer;
BEGIN
  IF p_key_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid attempt key';
  END IF;
  INSERT INTO public.returning_pin_attempts(key_hash) VALUES (p_key_hash) ON CONFLICT (key_hash) DO NOTHING;
  SELECT * INTO r FROM public.returning_pin_attempts WHERE key_hash = p_key_hash FOR UPDATE;
  IF r.locked_until IS NOT NULL AND r.locked_until > now() THEN
    RETURN GREATEST(1, ceil(extract(epoch FROM (r.locked_until - now())))::integer);
  END IF;
  IF r.failed_attempts >= 5 THEN
    -- Every allowed attempt is already in flight: lock now instead of granting a sixth guess.
    new_count := LEAST(r.lock_count + 1, 100);
    UPDATE public.returning_pin_attempts
      SET lock_count = new_count, failed_attempts = 0, updated_at = now(),
          locked_until = now() + make_interval(secs => public.returning_pin_lock_seconds(new_count))
      WHERE key_hash = p_key_hash;
    RETURN public.returning_pin_lock_seconds(new_count);
  END IF;
  UPDATE public.returning_pin_attempts
    SET failed_attempts = r.failed_attempts + 1, locked_until = NULL, updated_at = now()
    WHERE key_hash = p_key_hash;
  RETURN 0;
END;
$beginattempt$;

-- Called after a wrong PIN. The attempt was already counted by begin_attempt; this applies the lock
-- when the fifth wrong attempt is reached. Returns seconds locked (0 = not locked).
CREATE OR REPLACE FUNCTION public.returning_pin_record_failure(p_key_hash varchar)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $recordfailure$
DECLARE
  r public.returning_pin_attempts%ROWTYPE;
  new_count integer;
BEGIN
  IF p_key_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid attempt key';
  END IF;
  SELECT * INTO r FROM public.returning_pin_attempts WHERE key_hash = p_key_hash FOR UPDATE;
  IF NOT FOUND THEN RETURN 0; END IF;
  IF r.locked_until IS NOT NULL AND r.locked_until > now() THEN
    RETURN GREATEST(1, ceil(extract(epoch FROM (r.locked_until - now())))::integer);
  END IF;
  IF r.failed_attempts >= 5 THEN
    new_count := LEAST(r.lock_count + 1, 100);
    UPDATE public.returning_pin_attempts
      SET lock_count = new_count, failed_attempts = 0, updated_at = now(),
          locked_until = now() + make_interval(secs => public.returning_pin_lock_seconds(new_count))
      WHERE key_hash = p_key_hash;
    RETURN public.returning_pin_lock_seconds(new_count);
  END IF;
  RETURN 0;
END;
$recordfailure$;

-- A correct PIN clears the counters and the escalation level.
CREATE OR REPLACE FUNCTION public.returning_pin_record_success(p_key_hash varchar)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $recordsuccess$
BEGIN
  IF p_key_hash !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'Invalid attempt key';
  END IF;
  DELETE FROM public.returning_pin_attempts WHERE key_hash = p_key_hash;
END;
$recordsuccess$;

REVOKE EXECUTE ON FUNCTION public.returning_pin_lock_seconds(integer) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.returning_pin_begin_attempt(varchar) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.returning_pin_record_failure(varchar) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.returning_pin_record_success(varchar) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.returning_pin_lock_seconds(integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.returning_pin_begin_attempt(varchar) TO service_role;
GRANT EXECUTE ON FUNCTION public.returning_pin_record_failure(varchar) TO service_role;
GRANT EXECUTE ON FUNCTION public.returning_pin_record_success(varchar) TO service_role;

COMMIT;
