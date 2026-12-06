# Bantay-Agapay: Beta-Tester Fix Report (2026-12-06)

Branch: `fix/beta-feedback-20261206`. Release SQL: `docs/sql/bantay-agapay-release-2026-12-06-paste-once.sql`.

## Summary

| # | Priority | Issue | Status |
|---|----------|-------|--------|
| 7 | P0 | Visit Student / Child Emergency registration errors | Fixed. Unit, end-to-end and SQL tests pass |
| 2 | P0 | No way to resolve "Needs Review" | Fixed. End-to-end tests pass |
| 9 | P0 | Student/guardian privacy (RA 10173) | Assessed. Recommendations below; registry kept |
| 1 | P1 | Camera orientation | Fixed. Needs a check on real phones (see Testing) |
| 3 | P1 | Visitor photos missing in admin records | Fixed. End-to-end tests pass |
| 6 | P1 | Building description during pre-registration | Fixed: registration and directions pages |
| 5 | P1 | Visitor types limited to Parent/Guardian/Guest/Alumni | Fixed: frontend, API and DB. SQL tests pass |
| 4 | P2 | Optional heading-up map rotation | Implemented. Calculations tested; needs a check on real phones |
| 8 | P2 | Real-time visitor position on map | Implemented. Calculations tested; needs a check on real phones |
| 10 | Critical | Registered photo at arrival/QR verification | Fixed for Security and Admin. End-to-end tests pass |
| — | Decision | SMS one-time codes retired | Done. The endpoint has been removed |

## Root causes and changes

### #7: Guardian registration errors

**Root causes**
1. Guardian details were compared as exact strings (`lower(trim())` in SQL, plus equivalent code in the app). Each of these caused a mismatch:
   - "Maria A. Santos" vs "Maria Santos"
   - "Grade 7" vs "7"
   - section spellings
   - any different way of writing an address
2. Ordinary guardian admission required a `biometric_status = 'MATCH'` from an automated face-comparison provider. No provider is configured, so a correct guardian could never be admitted.
3. The visitor-type dropdown offered types that the API then rejected for child-related purposes. Visitors only saw the error after taking their photo.

**Changes**
- New matcher in `lib/client-compliance.ts` (`guardianMatchReport`), which compares field by field:
  - first given name plus surname; middle names and initials are ignored
  - "Ma." is read as Maria
  - accents and suffixes are ignored
  - compound surnames are joined (de la Cruz = Delacruz)
  - grades are normalised ("Grade 7", "G-7", "VII" and "07" all count as 7)
- Fields that block approval: phone, birth date, guardian name, student name, grade.
- Section and address are **advisory only**: they are shown to staff but never block. Sections change each school year and addresses are written in many ways.
- Migration 15 rewrites `admit_pre_registration`:
  - The fuzzy string comparisons are removed.
  - The hard checks stay: an active, verified guardian; an active student link; birth date and phone matching the registry.
  - Admission is blocked if the face-comparison result is `NO_MATCH`, `PENDING` or `ERROR`. Without a provider, the guard's side-by-side check against the reference photo is the required check.
- Registration offers only Parent/Guardian for child-related purposes and switches the type automatically.

### #2: Needs Review workflow

**Root cause:** flagged records could be seen but not acted on. There was no correction path or approval action, and the gate returned a bare 409 with no explanation.

**Changes**
- The gate screen lists every blocker in plain language, e.g. "Student name differs from the school record", "Registered photo has not been checked".
- **Admin only, with a required note:**
  - *Save corrections & re-verify*: fixes typos and re-runs the registry match. The phone number cannot be edited.
  - *Approve registration (clear flag)*: requires the guardian details to match. The photo must then be checked again by the guard.
- Both actions write to `audit_logs`.
- Queue items open by record id, and flagged items stay visible for 7 days.

### #10 and #3: Registered photo at verification and in admin records

**Root cause:** the gate and admin pages never loaded the stored photo. The photo check could be marked "passed" with no image on screen.

**Changes**
- New `GET /api/staff/visitor-photo`: staff-only, streams the photo from the private bucket, never cached.
- The photo appears on:
  - the gate verification screen (large)
  - the checkout scanner
  - the on-campus roster
  - both admin record tabs
- A guardian's enrolled reference photo is shown beside their photo.
- **Missing photo:** an explicit alert reads "Registered photo unavailable — visual identity verification cannot be completed." The photo check cannot be marked passed and approval is blocked. A missing photo can never count as verified.

### #6: Building description

- The destination card on the registration page shows the description, location and landmark, with a fallback when none is set.
- The directions page shows the same description.
- Admins edit the description and landmark in Destination Management.

### #5: Visitor types

- Updated `VISITOR_TYPES`, the validation schema, the registration form, the legacy form and the offline demo.
- **DB:** trigger `trg_pre_registration_visitor_type` runs **BEFORE INSERT only**, so existing "Supplier"/"Other" rows remain readable and updatable. An SQL test confirms this.

### #1: Camera orientation

- The live front-camera preview is mirrored like a selfie, so moving left moves the image left, as the head-turn prompts expect.
- The saved photo is not mirrored, so it matches what the guard sees in person.
- Uploaded photos are decoded with their EXIF rotation, so phone portraits are no longer saved sideways.

### #4 and #8: Live position and map rotation

**Design:** the campus map is an illustration, not a GPS map, so it has to be calibrated first.

**Admin calibration** (Campus Wayfinding, step 4):
- Admin taps three or more identifiable spots on the map and records each spot's GPS: by standing there (accuracy of ±12 m or better is required) or by pasting coordinates from Google Maps.
- A least-squares fit (`lib/georef.ts`) works out scale and the direction of north.
- The save is rejected if the points disagree by more than 15 m.

**Visitor live position** (directions page):
- Available only after entry is approved, and only after the visitor presses **Show My Position**.
- Position is calculated **only on the phone**. Nothing is sent to the school or stored. *Stop & Clear* discards it.
- Shows an accuracy circle. Above ±20 m the position is labelled approximate; above ±60 m it is hidden with an explanation.
- Shows an "outside the mapped campus" message, a straight-line distance and the direction to the destination, and flags readings older than 30 seconds.

**Map orientation:** *As printed* (default), *North up*, or *Direction I'm walking*.
- Heading comes from the compass (iOS asks permission; uncalibrated readings over ±25° are discarded) or, failing that, the GPS direction of travel.
- The heading only updates while walking (≥0.7 m/s), with smoothing and a 5° deadband. When standing still or when the heading is unreliable, rotation freezes with a note.
- Turning past north takes the short way round.

**Fallback:** with no calibration, the earlier "near campus" check stays and visitors see the static map only.

### SMS one-time codes retired (school decision)

- Removed from registration, along with the `/api/returning/otp` endpoint and its tests. A guard test stops the SMS step being re-added.
- The rate limits (12 per hour per network, 5 per day per phone) remain.
- **Trade-off:** ownership of the phone number is no longer proven. For guardian visits, the guard's side-by-side photo check against the school's reference photo is the identity control.
- The tables from migration 13 remain but are unused.

## Database changes

All changes are incremental; nothing is dropped and `00_initial_schema.sql` is not run.

- `15_beta_feedback_guardian_admission.sql`:
  - `CREATE OR REPLACE` of `admit_pre_registration`, still executable only by `service_role`
  - an insert-only trigger restricting visitor types
  - safe to run more than once
- **Release file** (paste once): one-shot 09–12, then 13, 14 and 15.
- **Settings keys (no schema change):**
  - `campus_map_georef_v1`: calibration points; these are school landmark coordinates, not visitor data
  - destination `description` and `landmark` were already columns

## Testing

**Automated:** 132 Node tests pass (`node --test tests/*.test.cjs`). Coverage includes:
- the end-to-end gate flows: guardian registration with no face-comparison provider; admin correction then approval; admin clears a flag and the guard re-checks the photo; a missing photo blocks entry
- the matcher's edge cases
- visitor types
- the calibration API's admin-only rule and quality checks
- the calibration maths
- the live-position privacy rules

**Type check and build:** `tsc` and `next build` are clean.

**SQL (PostgreSQL 16, disposable Docker container):** the release file applies cleanly on a database at migration 08 and on one at 09. Afterwards, the location, gate-transaction and new migration-15 tests all pass. Migration 15 also runs twice without error. These SQL tests now run in CI on every push.

**Not yet tested on real devices:**
- **#1:** mirroring and EXIF rotation on iPhone and Android.
- **#4/#8:** GPS and compass behaviour. This cannot be simulated reliably: it needs a walk-through on campus with one iPhone and one Android phone after an admin calibrates the map.

**Recommended acceptance checks after deploy**
1. Staff login.
2. A guardian registers for "Visit Student" with slightly different formatting (e.g. "Grade 7", no middle initial). The registration should not be flagged.
3. Enter a deliberately wrong student name. The record should be flagged; then an admin corrects it, the guard checks the photo and approves.
4. The gate and admin records show the visitor's photo.
5. Calibrate four points, then walk the route with each phone.

## Outstanding issues and limitations

- **Live position accuracy:** GPS is typically ±5–15 m outdoors and much worse near or inside buildings. The page labels or hides low-accuracy positions but cannot detect which floor the visitor is on.
- **Compass:** some Android browsers don't provide an absolute compass, and iOS requires permission. Without either, the map uses the GPS direction of travel while walking, or north-up.
- **No automated face comparison:** identity relies on the guard's visual check. If a provider is contracted later, set `BA_FACE_COMPARISON_URL`, `BA_FACE_COMPARISON_SECRET` and `BA_FACE_MIN_CONFIDENCE`; the gate then requires the provider's MATCH automatically.
- **Phone ownership:** not verified (SMS retired), as described above.
- **Rotated map labels:** in North-up and walking-direction modes, labels rotate with the map image.
- **Earlier audit items still open:**
  - rotate the leaked key
  - RLS review of the legacy tables
  - Next.js security upgrade
  - enforce the data-retention schedule

## Privacy assessment (#9, RA 10173 Data Privacy Act)

**Current state**
- The school's registry holds guardian name, birth date, address, phone and a reference photo, plus student name, grade and section, and the guardian–student link.
- **No student photographs** are collected.
- Registry data never reaches visitors or the public. Registration responses never reveal whether details matched, so the form cannot be used to look up a student. The registry is visible only to verified staff through server routes, the storage buckets are private, and photo links are short-lived or staff-only.

**Recommendation: keep the registry, minimised.** It is the only reliable way to stop an unauthorised adult from collecting a child, which is a legitimate interest and a child-protection purpose. Specifically:
1. **Data minimisation:** address no longer affects verification. Consider making it optional at enrolment and removing it from registration (requires a policy decision).
2. **Retention:** define and enforce periods, e.g. visitor photos and pre-registrations 90 days after the visit, audit logs per policy, and registry entries until the student leaves plus a short buffer. Automate deletion. *This is not yet enforced in the database.*
3. **Documentation:** update the Privacy Impact Assessment and the privacy notice to cover guardian reference photos, the guard's visual check, and the optional on-device location (which is not collected).
4. **Access:** keep guardian corrections admin-only and audited (implemented). Review who has Admin.
5. **Data subject rights:** the existing privacy-request register handles access and erasure requests. Erasure still needs manual evidence.

## Deployment notes

**Order:** run the database step, then set environment variables, then deploy. Deploying first breaks staff login until both are done.

1. **Supabase (SQL Editor):**
   - Run `SELECT to_regclass('public.pre_registrations');`. It must return NULL; otherwise stop.
   - Confirm a backup exists.
   - Paste `docs/sql/bantay-agapay-release-2026-12-06-paste-once.sql` and run it. It should finish with "all migrations applied".
2. **Vercel (Production environment variables):**
   - Set `BA_RATE_LIMIT_SECRET` to 32 or more random characters.
   - `BA_OTP_HMAC_SECRET` and the `TEXTBEE_*` variables are no longer needed.
3. **Deploy:** push/merge to `main` (a fast-forward).
4. **Post-deploy:**
   - Run the acceptance checks above.
   - Check Admin → Health.
   - Optionally calibrate the map (Admin → Campus Wayfinding → step 4).
