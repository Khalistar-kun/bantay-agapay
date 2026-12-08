import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { schoolDb, denyCrossOrigin, noStore } from '@/lib/server/client-compliance-db'
import { PHONE } from '@/lib/client-compliance'
import { consumeRateLimit } from '@/lib/server/rate-limit'
import { smsGatewayConfigured, sendReturningOtp } from '@/lib/server/sms-gateway'
import { hasReturningRecord, loadReturningProfile, returningHmac, returningPhoneHash, returningSecret, signReturningGrant } from '@/lib/server/returning-visitor'

/*
 * OPTIONAL returning-visitor prefill. Registration itself never requires an SMS code; this endpoint
 * only lets someone who proves possession of a previously used mobile number reload their own saved
 * details. Nothing about stored records is revealed before the code is verified, and the request step
 * answers identically whether or not the number has records.
 */
export const dynamic = 'force-dynamic'
const fail = (message: string, status: number) => NextResponse.json({ error: message }, { status, headers: noStore })
const configured = () => {
  try { returningSecret() } catch { return false }
  return smsGatewayConfigured() && (process.env.BA_RATE_LIMIT_SECRET || '').length >= 32
}

export async function GET() {
  return NextResponse.json({ available: configured() }, { headers: noStore })
}

export async function POST(req: NextRequest) {
  const cross = denyCrossOrigin(req); if (cross) return cross
  let body: Record<string, unknown>
  try {
    const raw = await req.text()
    if (raw.length > 2000) return fail('Invalid request', 400)
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fail('Invalid request', 400)
    body = parsed as Record<string, unknown>
  } catch { return fail('Invalid request', 400) }
  const phone = body.contactNumber
  if (typeof phone !== 'string' || !PHONE.test(phone)) return fail('Enter a valid Philippine mobile number', 400)
  const action = body.action
  if (action !== 'request' && action !== 'verify') return fail('Unknown action', 400)
  if (!configured()) return fail('Returning-visitor lookup is unavailable. Please enter your details manually.', 503)
  try {
    const phoneHash = returningPhoneHash(phone)
    const db = schoolDb()
    if (action === 'request') {
      const okIp = await consumeRateLimit(req, 'returning-otp-ip', 'new', 8, 3600)
      const okPhone = await consumeRateLimit(req, 'returning-otp-phone', phone, 4, 86400)
      if (!okIp || !okPhone) return fail('Too many requests. Please enter your details manually or contact the school.', 429)
      // SMS is only spent on numbers with records; the reply is identical either way (no enumeration).
      if (await hasReturningRecord(db, phone)) {
        const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0')
        const id = crypto.randomUUID()
        const { error: created } = await db.from('returning_otp_challenges').insert({
          id, phone_hash: phoneHash, code_hash: returningHmac('otp|' + id + '|' + code),
          expires_at: new Date(Date.now() + 5 * 60_000).toISOString()
        })
        if (created) throw Error('challenge')
        if (!await sendReturningOtp(phone, code)) {
          await db.from('returning_otp_challenges').delete().eq('id', id)
          return fail('The SMS could not be sent. Please enter your details manually.', 503)
        }
      }
      return NextResponse.json({
        message: 'If this number was used before, a six-digit code was sent by SMS. If nothing arrives, continue by entering your details.'
      }, { headers: noStore })
    }
    const code = body.code
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return fail('Enter the six-digit code', 400)
    if (!await consumeRateLimit(req, 'returning-otp-verify', phone, 10, 3600)) return fail('Too many attempts. Please enter your details manually.', 429)
    const { data: challenge, error } = await db.from('returning_otp_challenges')
      .select('id,code_hash,attempts,expires_at').eq('phone_hash', phoneHash).is('consumed_at', null)
      .gte('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle()
    if (error) throw Error('challenge')
    if (!challenge || challenge.attempts >= 5) return fail('The code is invalid or expired', 401)
    const computed = Buffer.from(returningHmac('otp|' + challenge.id + '|' + code), 'hex')
    const stored = Buffer.from(challenge.code_hash, 'hex')
    if (computed.length !== stored.length || !crypto.timingSafeEqual(computed, stored)) {
      await db.from('returning_otp_challenges').update({ attempts: challenge.attempts + 1 })
        .eq('id', challenge.id).eq('attempts', challenge.attempts).is('consumed_at', null)
      return fail('The code is invalid or expired', 401)
    }
    const used = await db.from('returning_otp_challenges').update({ consumed_at: new Date().toISOString() })
      .eq('id', challenge.id).is('consumed_at', null).lt('attempts', 5)
      .gte('expires_at', new Date().toISOString()).select('id').maybeSingle()
    if (used.error || !used.data) return fail('The code is invalid or expired', 401)

    const { profile, photoPath } = await loadReturningProfile(db, phone)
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
      grant: signReturningGrant(phone, reusable ? photoPath : null),
      notice: 'Number verified. Review your details, choose today\'s purpose and destination. Security still verifies you at the gate.'
    }, { headers: noStore })
  } catch {
    return fail('Lookup is temporarily unavailable. Please enter your details manually.', 503)
  }
}
