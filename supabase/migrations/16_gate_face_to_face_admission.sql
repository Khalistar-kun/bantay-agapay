-- Gate admission no longer depends on the school guardian registry.
-- The guard verifies the visitor face to face against the registered photo, so
-- admit_pre_registration drops the registry-based guardian/student authorization block.
-- Still enforced: open + unexpired pass, guard's photo review = PASSED, approved security account.
-- Child release stays a separate school procedure.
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
      'biometric_status', pr.biometric_status,
      'guardian_details_status', pr.guardian_details_status));

  RETURN QUERY SELECT created_visit, pr.full_name::text;
END;
$admission$;
REVOKE EXECUTE ON FUNCTION public.admit_pre_registration(uuid, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admit_pre_registration(uuid, uuid)
  TO service_role;

COMMIT;
