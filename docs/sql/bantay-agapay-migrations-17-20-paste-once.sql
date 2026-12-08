-- Bantay-Agapay migrations 17-20, paste once into the Supabase SQL Editor and Run.
-- Prerequisites: migrations 10 and 11 applied; 16 already applied. Each part is idempotent.

-- ===== 17_returning_visitor_prefill.sql =====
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

-- ===== 18_qr_expiry_consistency.sql =====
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

-- ===== 19_personnel_auth_fixes.sql =====
-- Personnel auth fixes (idempotent). Staff sign in by exact-but-case-insensitive
-- full name or by contact number, so stored names must be whitespace-normalised
-- and the columns the auth routes rely on must exist.
BEGIN;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS phone_number varchar(20);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS password_hash text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS position varchar(120);
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS status varchar(50) NOT NULL DEFAULT 'APPROVED';
ALTER TABLE public.profiles ALTER COLUMN email DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_phone_number_unique
  ON public.profiles(phone_number) WHERE phone_number IS NOT NULL;

-- Collapse stray/duplicate whitespace so name logins match what staff type.
UPDATE public.profiles
   SET full_name = btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'))
 WHERE full_name <> btrim(regexp_replace(full_name, '[[:space:]]+', ' ', 'g'));

-- Name-login lookups are case-insensitive.
CREATE INDEX IF NOT EXISTS idx_profiles_full_name_lower ON public.profiles (lower(full_name));

COMMIT;

-- ===== 20_destination_mapping_fixes.sql =====
-- Destination mapping fixes (idempotent; safe to re-run).
-- Coordinates are pixels on public/campus-map.png (2048x1536), read directly
-- from the building labels / main-gate arrow printed on that image.
BEGIN;

-- 1. Administration Office (Building 15) must be an active, selectable
--    destination. Keyed on the stable building label, not the row id.
UPDATE public.destinations
SET active = true,
    category = COALESCE(category, 'Administration'),
    updated_at = now()
WHERE building = 'Building 15'
  AND active IS DISTINCT FROM true;

-- 2. Two seed pins sat on a neighbouring building's label box in migration 05.
--    Only moved while still at the original seed value, so an administrator's
--    own correction made in the wayfinding editor is never overwritten.
--    Juan Luna (Building 11): label box centre is x~1435; 1300 fell inside
--    Antonio Luna's (Building 12) box.
UPDATE public.destinations
SET map_x = 1435, map_y = 315, updated_at = now()
WHERE building = 'Building 11 (Municipal)' AND map_x = 1300 AND map_y = 315;

--    Anacleto F. Enriquez (Building 34): pin was on the top-left corner of the
--    label box; the box centre is (1360, 1290).
UPDATE public.destinations
SET map_x = 1360, map_y = 1290, updated_at = now()
WHERE building = 'Building 34' AND map_x = 1280 AND map_y = 1255;

-- 3. No main gate was ever seeded, so no route could be published or shown.
--    The "MAIN GATE" arrow/bar on the map is at about (668, 178). Inserted only
--    when no gate exists; an administrator-set gate is never replaced.
INSERT INTO public.system_settings (key, value)
VALUES ('campus_wayfinding_gate_v1', '{"x":668,"y":178}')
ON CONFLICT (key) DO NOTHING;

COMMIT;
