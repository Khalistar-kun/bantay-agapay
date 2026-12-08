const KEY = "bantay-agapay.pass"
export type SavedPass = { token: string; reference: string }

/** Remember the pass link on this device. The QR image is re-rendered from the token and the pass
 *  data is always re-read from the server, so nothing but the token and reference is stored. */
export function rememberPass(pass: SavedPass) {
  try { localStorage.setItem(KEY, JSON.stringify(pass)) } catch { /* private mode: the URL still works */ }
}
export function readSavedPass(): SavedPass | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || "null")
    return v && /^[a-f0-9]{32}$/i.test(v.token) ? { token: v.token, reference: String(v.reference || "") } : null
  } catch { return null }
}
