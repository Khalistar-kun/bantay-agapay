-- BANTAY-AGAPAY 15: beta-feedback fixes for guardian admission and visitor types.
-- Requires migrations 10-14. Safe to re-run (CREATE OR REPLACE / DROP TRIGGER IF EXISTS).
-- Does NOT modify or delete any existing row.
--
-- 1. admit_pre_registration previously re-compared every guardian/student text field
--    with lower(trim()), a stricter rule than the application's matcher. A registration
--    the gate showed as MATCH could still be rejected ("Entry could not be approved").
--    It also required biometric_status = 'MATCH', which can never happen while no
--    face-comparison provider is contracted, so no Visit Student / Child Emergency
--    visitor could ever be admitted.
--    The function now verifies the hard anchors in SQL (active, verified guardian; active
--    guardian->student link; same SMS-verified number; same birth date; the matcher's
--    recorded MATCH) and accepts biometric_status MATCH or NOT_REQUIRED. The server sets
--    NOT_REQUIRED only when no provider is configured, and then requires the guard's
--    side-by-side review of the enrolled reference photo (photo_review_status = PASSED).
-- 2. New pre-registrations may only use the four approved visitor types. Enforced on
--    INSERT only, so legacy rows (Supplier/Government/Other) can still be reviewed,
--    admitted, checked out and reported without constraint violations.
BEGIN;

CREATE OR REPLACE FUNCTION public.admit_pre_registration(p_id uuid, p_staff_id uuid)
RETURNS TABLE(visit_id uuid, visitor_name text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $admission$
DECLARE
  pr public.pre_registrations%ROWTYPE;
  v_id uuid;
  created_visit uuid;
BEGIN
  SELECT * INTO pr FROM public.pre_registrations WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR pr.status <> 'PRE_REGISTERED' OR pr.expires_at <= now() THEN
    RAISE EXCEPTION 'Pass is expired, flagged or already used';
  END IF;

  IF pr.photo_review_status <> 'PASSED' THEN
    RAISE EXCEPTION 'Manual photo verification incomplete';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles p
    WHERE p.id = p_staff_id AND p.active
      AND p.status = 'APPROVED' AND p.role IN ('ADMIN', 'SECURITY')
  ) THEN
    RAISE EXCEPTION 'Security account is not approved';
  END IF;

  IF pr.purpose IN ('Child Emergency', 'Visit Student') THEN
    IF pr.visitor_type NOT IN ('Parent', 'Guardian')
        OR pr.guardian_details_status <> 'MATCH'
        OR pr.biometric_status NOT IN ('MATCH', 'NOT_REQUIRED')
        OR pr.guardian_id IS NULL OR pr.student_id IS NULL
        OR NOT EXISTS (
          SELECT 1 FROM public.authorized_guardians g
          JOIN public.student_guardians sg ON sg.guardian_id = g.id
          JOIN public.students s ON s.id = sg.student_id
          WHERE g.id = pr.guardian_id AND s.id = pr.student_id
            AND g.active AND g.verified_at IS NOT NULL
            AND sg.active AND s.active
            AND g.birth_date = pr.guardian_birth_date
            AND g.contact_number = pr.contact_number
        ) THEN
      RAISE EXCEPTION 'Guardian authorization missing, changed or unmatched';
    END IF;
  END IF;

  INSERT INTO public.visitors(full_name, contact_number, visitor_type, face_reference_path)
  VALUES(pr.full_name, pr.contact_number, pr.visitor_type, pr.visitor_photo_path)
  RETURNING id INTO v_id;

  INSERT INTO public.visits(
    visitor_id, destination_id, reference_number, purpose, public_token,
    status, registration_time, approved_at, approved_by, check_in, pre_registration_id
  ) VALUES (
    v_id, pr.destination_id, pr.reference_number, pr.purpose, pr.public_token,
    'INSIDE', now(), now(), p_staff_id, now(), pr.id
  ) RETURNING id INTO created_visit;

  UPDATE public.pre_registrations
  SET status = 'ADMITTED', visit_id = created_visit,
      reviewed_by = p_staff_id, reviewed_at = now()
  WHERE id = pr.id;

  INSERT INTO public.audit_logs(user_id, action, entity_type, entity_id, metadata)
  VALUES(p_staff_id, 'GATE_ENTRY_APPROVED', 'visit', created_visit,
    jsonb_build_object('pre_registration_id', pr.id, 'reference', pr.reference_number,
      'biometric_status', pr.biometric_status));

  RETURN QUERY SELECT created_visit, pr.full_name::text;
END;
$admission$;
REVOKE EXECUTE ON FUNCTION public.admit_pre_registration(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_pre_registration(uuid, uuid)
  TO service_role;

CREATE OR REPLACE FUNCTION public.enforce_approved_visitor_type()
RETURNS trigger
LANGUAGE plpgsql SET search_path = ''
AS $types$
BEGIN
  IF NEW.visitor_type NOT IN ('Parent', 'Guardian', 'Guest', 'Alumni') THEN
    RAISE EXCEPTION 'Visitor type must be Parent, Guardian, Guest or Alumni'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$types$;
REVOKE EXECUTE ON FUNCTION public.enforce_approved_visitor_type() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_pre_registration_visitor_type ON public.pre_registrations;
CREATE TRIGGER trg_pre_registration_visitor_type
  BEFORE INSERT ON public.pre_registrations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_approved_visitor_type();

COMMIT;

-- Verification (read-only):
-- SELECT pg_get_functiondef('public.admit_pre_registration(uuid,uuid)'::regprocedure) LIKE '%NOT_REQUIRED%';
-- SELECT tgname FROM pg_trigger WHERE tgname = 'trg_pre_registration_visitor_type';
-- SELECT visitor_type, count(*) FROM public.pre_registrations GROUP BY 1;  -- legacy values are untouched
