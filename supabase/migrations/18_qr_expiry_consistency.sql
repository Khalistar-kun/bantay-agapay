-- 18_qr_expiry_consistency.sql
-- Documents and re-asserts the single QR pass expiry rule (see lib/pass-expiry.ts).
-- Idempotent. NOT applied automatically.
BEGIN;

-- A pass issued at insert time is valid for 48 hours (absolute instant; Asia/Manila is display-only).
ALTER TABLE public.pre_registrations
  ALTER COLUMN expires_at SET DEFAULT now() + INTERVAL '48 hours';

COMMENT ON COLUMN public.pre_registrations.expires_at IS
  'Absolute UTC instant. Pass is expired when expires_at <= now() (limits NEW ENTRY only; an ADMITTED pass still checks out with the same QR). Default 48h from issue; admin flag-clearing on an expired pass extends it to now()+24h.';

-- Pending-pass lookups by status + expiry (gate queue, admin stats).
CREATE INDEX IF NOT EXISTS idx_prereg_status_expires
  ON public.pre_registrations(status, expires_at);

COMMIT;
