-- M17: Returning-visitor prefill support (STAGING FIRST; requires migrations 10 and 11).
-- Lookup is by SMS-verified mobile number, performed only server-side with the service role.
-- Adds an index so latest-record lookups by number are fast; stores no new personal data.
BEGIN;

CREATE INDEX IF NOT EXISTS idx_prereg_contact_submitted
  ON public.pre_registrations (contact_number, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_visitors_contact_created
  ON public.visitors (contact_number, created_at DESC);

-- Returning-lookup challenges remain service-role only (see migration 11).
ALTER TABLE public.returning_otp_challenges ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.returning_otp_challenges FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.returning_otp_challenges TO service_role;

COMMIT;
