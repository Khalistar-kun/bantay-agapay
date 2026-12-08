import crypto from 'crypto'
import { schoolDb } from '@/lib/server/client-compliance-db'
import { VISITOR_TYPES, normalizedWords } from '@/lib/client-compliance'

/**
 * Returning-visitor convenience prefill. Everything here runs ONLY after the caller has
 * proved possession of the mobile number with a one-time SMS code (app/api/returning/lookup).
 * It never authorizes entry, guardian status or skipping the gate: a NEW pre-registration
 * (new QR, purpose and destination) is always created and the guard still verifies the person.
 */
export const GRANT_TTL_SECONDS = 15 * 60
/** Stored photos older than this are not offered for reuse; the visitor retakes instead. */
export const REUSE_PHOTO_MAX_DAYS = 180
const STORED_PHOTO_PREFIX = 'pre-register/'

export function returningSecret(): string {
  const secret = process.env.BA_OTP_HMAC_SECRET || process.env.BA_RATE_LIMIT_SECRET || ''
  if (secret.length < 32) throw Error('Returning visitor verification is not configured')
  return secret
}
export function returningHmac(value: string): string {
  return crypto.createHmac('sha256', returningSecret()).update(value).digest('hex')
}
export const returningPhoneHash = (phone: string) => returningHmac('phone|' + phone)

type GrantPayload = { ph: string; pp: string | null; exp: number; ar?: string }
const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64url')

/**
 * Short-lived signed proof that this phone passed verification (and may reuse one stored photo).
 * A PIN grant also carries the anchor registration id: saved details may then only come from that row.
 */
export function signReturningGrant(phone: string, photoPath: string | null, anchorId?: string): string {
  const payload: GrantPayload = {
    ph: returningPhoneHash(phone), pp: photoPath, exp: Math.floor(Date.now() / 1000) + GRANT_TTL_SECONDS,
    ...(anchorId ? { ar: anchorId } : {})
  }
  const body = b64(JSON.stringify(payload))
  return 'g1.' + body + '.' + returningHmac('returning-grant-v1|' + body)
}
export function verifyReturningGrant(token: unknown, phone: string): { photoPath: string | null; anchorId: string | null } | null {
  if (typeof token !== 'string' || token.length > 1500) return null
  const parts = token.split('.')
  if (parts.length !== 3 || parts[0] !== 'g1') return null
  try {
    const expected = Buffer.from(returningHmac('returning-grant-v1|' + parts[1]), 'hex')
    const given = Buffer.from(parts[2], 'hex')
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as GrantPayload
    if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null
    const ph = Buffer.from(String(payload.ph), 'hex'), mine = Buffer.from(returningPhoneHash(phone), 'hex')
    if (ph.length !== mine.length || !crypto.timingSafeEqual(ph, mine)) return null
    if (payload.pp !== null && (typeof payload.pp !== 'string' || !payload.pp.startsWith(STORED_PHOTO_PREFIX) || payload.pp.includes('..')))
      return null
    if (payload.ar !== undefined && (typeof payload.ar !== 'string' || !/^[0-9a-f-]{36}$/i.test(payload.ar))) return null
    return { photoPath: payload.pp, anchorId: payload.ar ?? null }
  } catch { return null }
}

export type ReturningProfile = {
  fullName: string; visitorType: string
  birthDate: string | null; address: string | null
  studentName: string | null; studentGrade: string | null; studentSection: string | null
  lastVisitAt: string | null
}
type Db = ReturnType<typeof schoolDb>

/** True when at least one earlier registration exists for this number (used to avoid wasted SMS). */
export async function hasReturningRecord(db: Db, phone: string): Promise<boolean> {
  const { count, error } = await db.from('pre_registrations').select('id', { count: 'exact', head: true }).eq('contact_number', phone)
  if (error) throw Error('Visitor records unavailable')
  if ((count || 0) > 0) return true
  const legacy = await db.from('visitors').select('id', { count: 'exact', head: true }).eq('contact_number', phone)
  if (legacy.error) throw Error('Visitor records unavailable')
  return (legacy.count || 0) > 0
}

/**
 * Details previously given with this verified number. If recent records disagree on the person's name
 * (a shared phone), nothing is prefilled: the visitor enters their own details.
 */
export async function loadReturningProfile(db: Db, phone: string): Promise<{ profile: ReturningProfile | null; photoPath: string | null }> {
  const { data, error } = await db.from('pre_registrations').select(
    'full_name,visitor_type,visitor_photo_path,photo_review_status,status,submitted_at,guardian_birth_date,guardian_address,student_full_name,student_grade,student_section'
  ).eq('contact_number', phone).order('submitted_at', { ascending: false }).limit(5)
  if (error) throw Error('Visitor records unavailable')
  const rows = data || []
  const toType = (t: string | null | undefined) => (VISITOR_TYPES as readonly string[]).includes(t || '') ? (t as string) : 'Guest'
  if (!rows.length) {
    const legacy = await db.from('visitors').select('full_name,visitor_type,created_at').eq('contact_number', phone)
      .order('created_at', { ascending: false }).limit(5)
    if (legacy.error) throw Error('Visitor records unavailable')
    const v = legacy.data || []
    if (!v.length || new Set(v.map(x => normalizedWords(x.full_name))).size !== 1) return { profile: null, photoPath: null }
    return { profile: { fullName: v[0].full_name, visitorType: toType(v[0].visitor_type), birthDate: null, address: null,
      studentName: null, studentGrade: null, studentSection: null, lastVisitAt: v[0].created_at || null }, photoPath: null }
  }
  if (new Set(rows.map(r => normalizedWords(r.full_name))).size !== 1) return { profile: null, photoPath: null }
  const latest = rows[0]
  const withGuardian = rows.find(r => r.guardian_birth_date && r.student_full_name)
  const cutoff = Date.now() - REUSE_PHOTO_MAX_DAYS * 86400_000
  const photoRow = rows.find(r => r.visitor_photo_path?.startsWith(STORED_PHOTO_PREFIX) &&
    r.photo_review_status !== 'FAILED' && r.status !== 'DENIED' && new Date(r.submitted_at).getTime() >= cutoff)
  return {
    profile: {
      fullName: latest.full_name, visitorType: toType(latest.visitor_type),
      birthDate: withGuardian?.guardian_birth_date ?? null, address: withGuardian?.guardian_address ?? null,
      studentName: withGuardian?.student_full_name ?? null, studentGrade: withGuardian?.student_grade ?? null,
      studentSection: withGuardian?.student_section ?? null, lastVisitAt: latest.submitted_at
    },
    photoPath: photoRow?.visitor_photo_path ?? null
  }
}

/**
 * PIN flow: the saved profile comes ONLY from the anchor registration (the one created when the PIN was
 * set, bound to this exact number). Older records for the same number are never read, so a PIN can only
 * unlock data it created.
 */
export async function loadAnchorProfile(db: Db, phone: string, anchorId: string): Promise<{ profile: ReturningProfile | null; photoPath: string | null }> {
  const { data: r, error } = await db.from('pre_registrations').select(
    'full_name,visitor_type,visitor_photo_path,photo_review_status,status,submitted_at,guardian_birth_date,guardian_address,student_full_name,student_grade,student_section'
  ).eq('id', anchorId).eq('contact_number', phone).maybeSingle()
  if (error) throw Error('Visitor records unavailable')
  if (!r) return { profile: null, photoPath: null }
  const type = (VISITOR_TYPES as readonly string[]).includes(r.visitor_type || '') ? (r.visitor_type as string) : 'Guest'
  const fresh = new Date(r.submitted_at).getTime() >= Date.now() - REUSE_PHOTO_MAX_DAYS * 86400_000
  const photoOk = r.visitor_photo_path?.startsWith(STORED_PHOTO_PREFIX) && r.photo_review_status !== 'FAILED' && r.status !== 'DENIED' && fresh
  return {
    profile: {
      fullName: r.full_name, visitorType: type, birthDate: r.guardian_birth_date ?? null, address: r.guardian_address ?? null,
      studentName: r.student_full_name ?? null, studentGrade: r.student_grade ?? null, studentSection: r.student_section ?? null,
      lastVisitAt: r.submitted_at
    },
    photoPath: photoOk ? r.visitor_photo_path : null
  }
}

/** Loads the stored JPEG a valid grant allows reusing; null if unavailable. */
export async function loadGrantedPhoto(db: Db, grant: unknown, phone: string): Promise<Buffer | null> {
  const verified = verifyReturningGrant(grant, phone)
  if (!verified?.photoPath) return null
  const file = await db.storage.from('visitor-faces').download(verified.photoPath)
  if (file.error || !file.data) return null
  const bytes = Buffer.from(await file.data.arrayBuffer())
  if (bytes.length < 100 || bytes.length > 512000 || bytes[0] !== 255 || bytes[1] !== 216 || bytes[2] !== 255) return null
  return bytes
}
