import { normalizePhone } from "@/lib/utils/phone"

/** Single source of truth for staff credential rules, shared by every route that creates or reads staff. */
export const STAFF_PASSWORD_MIN = 12
export const STAFF_PASSWORD_MAX = 72 // bcrypt silently ignores bytes past 72

/** Trim and collapse internal whitespace (incl. NBSP) so "Juan  Dela Cruz " matches "Juan Dela Cruz". */
export function normalizeStaffName(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\s\u00a0]+/g, " ").trim() : ""
}

/** Returns a canonical 11-digit PH mobile number (09XXXXXXXXX) or null. */
export function parseStaffPhone(value: unknown): string | null {
  if (typeof value !== "string") return null
  const normalized = normalizePhone(value.trim())
  return /^09\d{9}$/.test(normalized) ? normalized : null
}

/** Returns an error message, or null when the password is acceptable. Never trims: spaces are legitimate. */
export function staffPasswordProblem(value: unknown): string | null {
  if (typeof value !== "string") return "Password is required"
  if (value.length < STAFF_PASSWORD_MIN) return `Password must be at least ${STAFF_PASSWORD_MIN} characters`
  if (Buffer.byteLength(value, "utf8") > STAFF_PASSWORD_MAX) return `Password must be at most ${STAFF_PASSWORD_MAX} bytes`
  return null
}

/** Escape LIKE/ILIKE wildcards so a typed name is matched literally, case-insensitively. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => "\\" + c)
}
