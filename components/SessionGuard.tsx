"use client"

import { useEffect } from "react"

// Staff sessions are server-side (7 days). If one ends while a page is open, any staff API call
// returns 401. Send the person to the sign-in page with a clear reason instead of leaving them on a
// page that shows vague errors. Visitor pages and the login call itself are never affected.
const STAFF_API = /^\/api\/(admin|security|staff|auth\/(me|photo))(\/|$)/

export default function SessionGuard() {
  useEffect(() => {
    const original = window.fetch
    let redirecting = false
    window.fetch = async (...args: Parameters<typeof fetch>) => {
      const response = await original(...args)
      try {
        const input = args[0]
        const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
        const path = new URL(raw, window.location.origin).pathname
        const onStaffPage = /^\/(admin|security)(\/|$)/.test(window.location.pathname)
        if (response.status === 401 && onStaffPage && STAFF_API.test(path) && !redirecting) {
          redirecting = true
          window.location.replace("/login?expired=1")
        }
      } catch { /* never block the original response */ }
      return response
    }
    return () => { window.fetch = original }
  }, [])
  return null
}
