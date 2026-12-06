-- Migration 15 functional tests against isolated PostgreSQL 16 (run after gate_transactions.sql).
-- Fictional data only. ON_ERROR_STOP makes any RAISE fail the job.
DO $betatest$
DECLARE
  school_admin uuid;
  guard uuid;
  student uuid;
  guardian uuid;
  office uuid;
  pr uuid;
  created_visit uuid;
BEGIN
  INSERT INTO public.profiles(full_name,role) VALUES('Beta Administrator','ADMIN') RETURNING id INTO school_admin;
  INSERT INTO public.profiles(full_name,role) VALUES('Beta Guard','SECURITY') RETURNING id INTO guard;
  INSERT INTO public.students(full_name,grade,section) VALUES('Ana B. Santos','Grade 7','Rizal') RETURNING id INTO student;
  INSERT INTO public.authorized_guardians(full_name,birth_date,address,contact_number,reference_photo_path,verified_by,verified_at,active)
    VALUES('Maria A. Santos','1984-04-02','Brgy. 1, Meycauayan','09175550000','references/beta.jpg',school_admin,now(),true)
    RETURNING id INTO guardian;
  INSERT INTO public.student_guardians(student_id,guardian_id,relationship,active) VALUES(student,guardian,'PARENT',true);
  INSERT INTO public.destinations(name,active) VALUES('Beta Faculty Office',true) RETURNING id INTO office;

  -- Beta #7: the guardian typed details in a different (but equivalent) format, which the
  -- application matcher accepted (MATCH). No comparison provider exists, so biometric is
  -- NOT_REQUIRED and the guard completed the side-by-side reference review (PASSED).
  -- Before migration 15 this was rejected by lower(trim()) string comparison and by the
  -- impossible biometric MATCH requirement.
  INSERT INTO public.pre_registrations(
    public_token,reference_number,full_name,contact_number,visitor_type,purpose,
    destination_id,visitor_photo_path,guardian_birth_date,guardian_address,
    student_full_name,student_grade,student_section,guardian_id,student_id,
    guardian_details_status,biometric_status,photo_review_status,privacy_acknowledged_at
  ) VALUES(
    repeat('e',32),'BBETA0001','MA. SANTOS','09175550000','Parent','Visit Student',office,'photo/beta.jpg',
    '1984-04-02','Barangay One Meycauayan City','ANA SANTOS','7','rizal',
    guardian,student,'MATCH','NOT_REQUIRED','PASSED',now()
  ) RETURNING id INTO pr;
  SELECT visit_id INTO created_visit FROM public.admit_pre_registration(pr,guard);
  IF created_visit IS NULL THEN RAISE EXCEPTION 'Beta #7: verified guardian with equivalent details was not admitted'; END IF;

  -- Hard anchors still enforced: a different birth date is refused even if the app said MATCH.
  INSERT INTO public.pre_registrations(
    public_token,reference_number,full_name,contact_number,visitor_type,purpose,
    destination_id,visitor_photo_path,guardian_birth_date,guardian_address,
    student_full_name,student_grade,student_section,guardian_id,student_id,
    guardian_details_status,biometric_status,photo_review_status,privacy_acknowledged_at
  ) VALUES(
    repeat('f',32),'BBETA0002','Maria Santos','09175550000','Parent','Child Emergency',office,'photo/beta2.jpg',
    '1990-01-01','Brgy. 1','Ana Santos','7','Rizal',guardian,student,'MATCH','NOT_REQUIRED','PASSED',now()
  ) RETURNING id INTO pr;
  BEGIN
    PERFORM public.admit_pre_registration(pr,guard);
    RAISE EXCEPTION 'Different guardian birth date was admitted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Guardian authorization missing%' THEN RAISE; END IF;
  END;

  -- A provider NO_MATCH (or pending/error) result still blocks admission.
  UPDATE public.pre_registrations SET guardian_birth_date='1984-04-02',biometric_status='NO_MATCH' WHERE id=pr;
  BEGIN
    PERFORM public.admit_pre_registration(pr,guard);
    RAISE EXCEPTION 'Biometric NO_MATCH was admitted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Guardian authorization missing%' THEN RAISE; END IF;
  END;
  UPDATE public.pre_registrations SET biometric_status='PENDING' WHERE id=pr;
  BEGIN
    PERFORM public.admit_pre_registration(pr,guard);
    RAISE EXCEPTION 'Pending provider comparison was admitted';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%Guardian authorization missing%' THEN RAISE; END IF;
  END;

  -- Beta #5: new registrations accept only the four approved visitor types ...
  BEGIN
    INSERT INTO public.pre_registrations(public_token,reference_number,full_name,contact_number,visitor_type,
      purpose,destination_id,visitor_photo_path,privacy_acknowledged_at)
    VALUES(repeat('c',32),'BBETA0003','Beta Supplier','09175550001','Supplier','Delivery',office,'photo/s.jpg',now());
    RAISE EXCEPTION 'Unapproved visitor type was accepted';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
  INSERT INTO public.pre_registrations(public_token,reference_number,full_name,contact_number,visitor_type,
    purpose,destination_id,visitor_photo_path,privacy_acknowledged_at)
  VALUES(repeat('d',32),'BBETA0004','Beta Alumna','09175550002','Alumni','School Business',office,'photo/a.jpg',now());

  -- ... while existing legacy rows stay intact and can still be updated (e.g. denied).
  ALTER TABLE public.pre_registrations DISABLE TRIGGER trg_pre_registration_visitor_type;
  INSERT INTO public.pre_registrations(public_token,reference_number,full_name,contact_number,visitor_type,
    purpose,destination_id,visitor_photo_path,privacy_acknowledged_at)
  VALUES(repeat('9',32),'BBETA0005','Legacy Supplier','09175550003','Supplier','Delivery',office,'photo/l.jpg',now())
  RETURNING id INTO pr;
  ALTER TABLE public.pre_registrations ENABLE TRIGGER trg_pre_registration_visitor_type;
  UPDATE public.pre_registrations SET status='DENIED',denial_reason='Beta test' WHERE id=pr;
  IF (SELECT visitor_type FROM public.pre_registrations WHERE id=pr)<>'Supplier' THEN
    RAISE EXCEPTION 'Legacy visitor type was altered';
  END IF;

  RAISE NOTICE 'Migration 15 beta-feedback admission tests passed';
END;
$betatest$;
