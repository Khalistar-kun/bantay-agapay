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
