import crypto from 'crypto'
import bcrypt from 'bcryptjs'
import { schoolDb } from '@/lib/server/client-compliance-db'
import { returningHmac } from '@/lib/server/returning-visitor'

/**
 * Visitor-set 6-digit PIN for the returning-visitor flow. The PIN is never stored, logged or returned:
 * only bcrypt(HMAC(server secret, number|PIN)) is kept, bound to the number and to the single
 * pre-registration ("anchor") created by the submission that set it.
 */
type Db = ReturnType<typeof schoolDb>
export const PIN_PATTERN = /^\d{6}$/
export const PIN_BCRYPT_COST = 12
export const PIN_GENERIC_ERROR = 'Number or PIN not recognised.'
export const PIN_WEAK_MESSAGE = 'Choose a PIN that is harder to guess (not 000000, 123456, repeating or sequential digits).'

/** True for PINs that are trivially guessable: repeats (111111, 121212, 123123), runs (123456, 987654), 112233, 123321. */
export function isWeakPin(pin: string): boolean {
  if (!PIN_PATTERN.test(pin)) return true
  for (const period of [1, 2, 3]) if (pin === pin.slice(0, period).repeat(6 / period)) return true
  const d = [...pin].map(Number)
  const steps = d.slice(1).map((n, i) => n - d[i])
  if (steps.every(s => s === 1) || steps.every(s => s === -1)) return true
  if (pin === pin.slice(0, 3) + [...pin.slice(0, 3)].reverse().join('')) return true // mirrored, e.g. 123321
  if (pin[0] === pin[1] && pin[2] === pin[3] && pin[4] === pin[5] && Number(pin[2]) - Number(pin[0]) === 1 && Number(pin[4]) - Number(pin[2]) === 1) return true
  return false
}

/** Validates a PIN + confirmation pair; returns an error message or null. */
export function pinProblem(pin: unknown, confirm: unknown): string | null {
  if (typeof pin !== 'string' || !PIN_PATTERN.test(pin)) return 'Your PIN must be exactly 6 digits.'
  if (confirm !== pin) return 'The two PIN entries do not match.'
  if (isWeakPin(pin)) return PIN_WEAK_MESSAGE
  return null
}

const secretInput = (phone: string, pin: string) => returningHmac('pin-v1|' + phone + '|' + pin)
export const hashPin = (phone: string, pin: string) => bcrypt.hash(secretInput(phone, pin), PIN_BCRYPT_COST)
let dummyHash: Promise<string> | null = null
/** Compares against a real hash even for unknown numbers so response time does not reveal existence. */
export async function comparePin(phone: string, pin: string, stored: string | null): Promise<boolean> {
  if (!stored) {
    dummyHash ||= bcrypt.hash(crypto.randomBytes(16).toString('hex'), PIN_BCRYPT_COST)
    await bcrypt.compare(secretInput(phone, pin), await dummyHash)
    return false
  }
  return bcrypt.compare(secretInput(phone, pin), stored)
}

/** Brute-force counters are keyed by the submitted number whether or not it has a PIN. */
export const attemptKey = (phone: string) => returningHmac('pin-attempt|' + phone)

async function rpcSeconds(db: Db, fn: string, key: string): Promise<number> {
  const { data, error } = await db.rpc(fn, { p_key_hash: key })
  if (error || typeof data !== 'number') throw Error('PIN verification unavailable')
  return data
}
/** Reserves an attempt atomically. 0 = go ahead, >0 = locked for that many seconds. */
export const beginPinAttempt = (db: Db, key: string) => rpcSeconds(db, 'returning_pin_begin_attempt', key)
export const recordPinFailure = (db: Db, key: string) => rpcSeconds(db, 'returning_pin_record_failure', key)
export async function recordPinSuccess(db: Db, key: string): Promise<void> {
  const { error } = await db.rpc('returning_pin_record_success', { p_key_hash: key })
  if (error) throw Error('PIN verification unavailable')
}

export async function loadPinRow(db: Db, phone: string): Promise<{ pin_hash: string; anchor_pre_registration_id: string } | null> {
  const { data, error } = await db.from('returning_visitor_pins').select('pin_hash,anchor_pre_registration_id')
    .eq('contact_number', phone).maybeSingle()
  if (error) throw Error('PIN verification unavailable')
  return data || null
}

/** True while this number's PIN is still anchored on exactly that registration (false after an admin reset). */
export async function anchorStillValid(db: Db, phone: string, anchorId: string): Promise<boolean> {
  const row = await loadPinRow(db, phone)
  return Boolean(row && row.anchor_pre_registration_id === anchorId)
}

/**
 * Stores the PIN only when the number has none (never overwrites: otherwise anyone could take over a
 * returning visitor by registering with their number). Silent by design: the caller's response must not
 * reveal whether a PIN already existed. Failures never affect the already-saved registration.
 */
export async function setPinIfAbsent(db: Db, phone: string, pin: string, anchorId: string): Promise<void> {
  try {
    const hash = await hashPin(phone, pin)
    // A plain INSERT: the primary key makes a concurrent/second PIN a harmless unique violation.
    await db.from('returning_visitor_pins').insert({ contact_number: phone, pin_hash: hash, anchor_pre_registration_id: anchorId })
  } catch { /* PIN is optional; registration already succeeded */ }
}

/** A PIN-authenticated visitor's newest registration becomes the anchor so saved details stay current. */
export async function moveAnchor(db: Db, phone: string, fromId: string, toId: string): Promise<void> {
  try {
    await db.from('returning_visitor_pins').update({ anchor_pre_registration_id: toId, updated_at: new Date().toISOString() })
      .eq('contact_number', phone).eq('anchor_pre_registration_id', fromId)
  } catch { /* best effort */ }
}

/** Admin reset: removes the PIN and the attempt counters for the number. Returns whether a PIN existed. */
export async function resetPin(db: Db, phone: string): Promise<boolean> {
  const { data, error } = await db.from('returning_visitor_pins').delete().eq('contact_number', phone).select('contact_number')
  if (error) throw Error('PIN reset failed')
  const cleared = await db.from('returning_pin_attempts').delete().eq('key_hash', attemptKey(phone))
  if (cleared.error) throw Error('PIN reset failed')
  return (data || []).length > 0
}
