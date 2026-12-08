import { NextRequest, NextResponse } from 'next/server'
import { schoolDb, denyCrossOrigin, noStore } from '@/lib/server/client-compliance-db'
import { PHONE } from '@/lib/client-compliance'
import { consumeRateLimit } from '@/lib/server/rate-limit'
import { loadAnchorProfile, returningSecret, signReturningGrant } from '@/lib/server/returning-visitor'
import {
  PIN_GENERIC_ERROR, PIN_PATTERN, attemptKey, beginPinAttempt, comparePin, loadPinRow, recordPinFailure, recordPinSuccess
} from '@/lib/server/returning-pin'

/*
 * Returning visitor sign-in with the visitor-set 6-digit PIN. Registration itself never needs a PIN.
 * Unknown number, wrong PIN and "no PIN set" are indistinguishable (same message, same work done), and
 * wrong-attempt counters are kept per submitted number whether or not it exists, so locks reveal nothing.
 * The PIN is never logged or echoed.
 */
export const dynamic = 'force-dynamic'
const fail = (message: string, status: number, headers: Record<string, string> = {}) =>
  NextResponse.json({ error: message }, { status, headers: { ...noStore, ...headers } })
const configured = () => {
  try { returningSecret() } catch { return false }
  return (process.env.BA_RATE_LIMIT_SECRET || '').length >= 32
}
const locked = (seconds: number) => fail(PIN_GENERIC_ERROR, 429, { 'Retry-After': String(Math.max(1, Math.ceil(seconds))) })

export async function GET() {
  return NextResponse.json({ available: configured() }, { headers: noStore })
}

export async function POST(req: NextRequest) {
  const cross = denyCrossOrigin(req); if (cross) return cross
  let body: Record<string, unknown>
  try {
    const parsed: unknown = await req.json()
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('Invalid request', 400)
    body = parsed as Record<string, unknown>
  } catch { return fail('Invalid request', 400) }
  const phone = body.contactNumber, pin = body.pin
  if (typeof phone !== 'string' || !PHONE.test(phone) || typeof pin !== 'string' || !PIN_PATTERN.test(pin))
    return fail('Enter your 11-digit mobile number and your 6-digit PIN.', 400)
  if (!configured()) return fail('PIN sign-in is unavailable. Please enter your details manually.', 503)
  try {
    if (!await consumeRateLimit(req, 'returning-pin-ip', 'new', 30, 3600))
      return fail('Too many attempts. Please try again later or register normally.', 429, { 'Retry-After': '3600' })
    const db = schoolDb()
    const key = attemptKey(phone)
    const wait = await beginPinAttempt(db, key)
    if (wait > 0) return locked(wait)
    const row = await loadPinRow(db, phone)
    const ok = await comparePin(phone, pin, row?.pin_hash ?? null)
    if (!ok || !row) {
      const nowLocked = await recordPinFailure(db, key)
      return nowLocked > 0 ? locked(nowLocked) : fail(PIN_GENERIC_ERROR, 401)
    }
    await recordPinSuccess(db, key)
    const { profile, photoPath } = await loadAnchorProfile(db, phone, row.anchor_pre_registration_id)
    if (!profile) return fail(PIN_GENERIC_ERROR, 401)
    let photoPreviewUrl: string | null = null
    if (photoPath) {
      const signed = await db.storage.from('visitor-faces').createSignedUrl(photoPath, 600)
      photoPreviewUrl = signed.data?.signedUrl ?? null
    }
    // Only offer reuse when the preview is actually viewable, so the visitor can see what they are reusing.
    const reusable = Boolean(photoPath && photoPreviewUrl)
    return NextResponse.json({
      verified: true, profile,
      photoPreviewUrl: reusable ? photoPreviewUrl : null,
      grant: signReturningGrant(phone, reusable ? photoPath : null, row.anchor_pre_registration_id),
      notice: 'Welcome back. Review your details, then choose today\'s purpose and destination. Security still verifies you at the gate.'
    }, { headers: noStore })
  } catch {
    return fail('Sign-in is temporarily unavailable. Please enter your details manually.', 503)
  }
}
