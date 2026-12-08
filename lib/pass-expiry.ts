/**
 * VISITOR QR PASS EXPIRY - single rule (server/database is the source of truth)
 *
 * - A pass is issued by POST /api/pre-register; pre_registrations.expires_at is set by the
 *   database default (now() + 48 hours, see supabase/migrations/18_qr_expiry_consistency.sql).
 *   It is an absolute instant (timestamptz, UTC). "Asia/Manila" is only a DISPLAY zone; it never
 *   changes when a pass expires.
 * - A PRE_REGISTERED / NEEDS_REVIEW pass is expired when expires_at <= now(). This matches the
 *   database admission check (admit_pre_registration: `expires_at <= now()`). An expired pass cannot
 *   be admitted; an administrator may clear a review flag, which extends an already-expired pass
 *   by PASS_EXTENSION_MS from that moment.
 * - Expiry only limits NEW ENTRY. After admission (ADMITTED) the same QR is used to check out, so
 *   an ADMITTED or EXITED pass is never reported as expired.
 * - Clients must not judge expiry with their own clock: GET /api/pre-register returns `expired`
 *   computed on the server with this function, and the pass page displays that value.
 */
export const PASS_EXTENSION_MS = 24 * 3600_000

export function isPassExpired(expiresAt: string | Date, nowMs: number = Date.now()): boolean {
  const t = new Date(expiresAt).getTime()
  return Number.isNaN(t) || t <= nowMs
}
