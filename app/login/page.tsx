"use client"

import { SignInOverlay } from "@/components/staff/SignOutOverlay"
import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { ShieldCheck, ArrowLeft, ArrowRight, CheckCircle2, ClipboardList, QrCode, User, Lock, School } from "lucide-react"

export default function LoginPage() {
  const router = useRouter()
  const [identifier, setIdentifier] = useState("")
  const [password, setPassword] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [signedOut, setSignedOut] = useState(false)
  const [welcome, setWelcome] = useState("")

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get("signedout") === "1") setSignedOut(true)
    if (params.get("expired") === "1") {
      setNotice("Your session ended. Please sign in again to continue.")
      return
    }
    if (params.get("signedout") === "1") return
    // Already signed in? Go straight to the right dashboard instead of showing the form again.
    fetch("/api/auth/me").then(async (res) => {
      if (!res.ok) return
      const me = await res.json()
      router.replace(me.role === "ADMIN" ? "/admin" : "/security")
    }).catch(() => {})
  }, [router])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setLoading(true)
    setError("")

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier, password }),
      })

      if (response.ok) {
        const { role } = await response.json()
        const destination = role === "ADMIN" ? "/admin" : "/security"
        setWelcome(role === "ADMIN" ? "admin dashboard" : "security dashboard")
        await new Promise((resolve) => setTimeout(resolve, 1100))
        router.replace(destination)
      } else {
        const data = await response.json()
        setError(data.error || "Login failed")
      }
    } catch (err) {
      setError("An error occurred. Please try again.")
      console.error(err)
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#faf6f8] [&_a:focus-visible]:outline [&_a:focus-visible]:outline-2 [&_a:focus-visible]:outline-offset-2 [&_a:focus-visible]:outline-[#82172a] [&_button:focus-visible]:outline [&_button:focus-visible]:outline-2 [&_button:focus-visible]:outline-offset-2 [&_button:focus-visible]:outline-[#82172a]">
      <SignInOverlay show={welcome !== ""} destination={welcome} />
      <header className="border-b border-[#f3e5e9] bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <Link href="/" className="flex min-w-0 items-center gap-3 rounded-lg">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#471320] text-[#fecb55]"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span>
            <span className="min-w-0"><span className="block truncate text-base font-bold text-[#471320]">Bantay-Agapay</span><span className="block truncate text-xs text-gray-600">AFGBMTS · Marilao, Bulacan</span></span>
          </Link>
          <Link href="/" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold text-[#82172a] hover:bg-[#f3e5e9]"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Welcome page</Link>
        </div>
      </header>

      <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="mb-8 max-w-2xl">
          <p className="mb-3 inline-flex items-center gap-2 rounded-full border border-[#f3e5e9] bg-white px-3 py-1.5 text-xs font-semibold uppercase tracking-widest text-[#82172a]"><School className="h-4 w-4" aria-hidden="true" /> Welcome to AFGBMTS</p>
          <p className="text-3xl font-bold leading-tight tracking-tight text-[#471320] sm:text-5xl">A warm welcome.<br /><span className="text-[#82172a]">A safer campus.</span></p>
          <p className="mt-3 text-base leading-relaxed text-gray-600">Bantay-Agapay is the visitor monitoring and campus wayfinding system of Assemblywoman Felicita G. Bernardino Memorial Trade School. Staff sign in here; visitors can register in a few taps.</p>
        </div>
        {signedOut && (
          <div role="status" className="ba-fade-up mb-6 flex items-start gap-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-900">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <p className="text-sm"><strong className="font-bold">You have been signed out.</strong> Your session on this device has ended. Sign in again below, or continue as a visitor.</p>
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-2 lg:gap-8">
          <section aria-labelledby="staff-title" className="rounded-3xl border border-[#f3e5e9] bg-white p-6 shadow-xl shadow-[#471320]/5 sm:p-8">
            <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#82172a] text-white"><Lock className="h-6 w-6" aria-hidden="true" /></span>
            <h1 id="staff-title" className="text-2xl font-bold tracking-tight text-[#471320] sm:text-3xl">Staff &amp; admin sign-in</h1>
            <p className="mt-1 text-sm text-gray-600">For security personnel and administrators of Bantay-Agapay.</p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-5">
              {notice && !error && <div role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">{notice}</div>}
              {error && <div role="alert" className="rounded-lg border border-red-400 bg-red-100 px-4 py-3 text-sm text-red-700">{error}</div>}

              <div>
                <label htmlFor="staff-phone" className="mb-2 block text-sm font-medium text-gray-700">Full Name or Contact Number</label>
                <input
                  id="staff-phone"
                  autoComplete="username"
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-[#82172a] focus:ring-[#82172a]"
                  placeholder="Full legal name or 09XXXXXXXXX"
                  required
                />
              </div>

              <div>
                <label htmlFor="staff-password" className="mb-2 block text-sm font-medium text-gray-700">Password</label>
                <input
                  id="staff-password"
                  autoComplete="current-password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:border-[#82172a] focus:ring-[#82172a]"
                  placeholder="••••••••"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="min-h-[48px] w-full rounded-lg bg-[#82172a] py-3 font-semibold text-white transition hover:bg-[#471320] disabled:opacity-50"
              >
                {loading ? "Logging in..." : "Login"}
              </button>
            </form>

            <p className="mt-6 text-center text-xs text-gray-600">
              Don&apos;t have an account? Ask your administrator to create one for you.
            </p>
          </section>

          <section aria-labelledby="visitor-title" className="overflow-hidden rounded-3xl border border-[#f3e5e9] bg-white shadow-xl shadow-[#471320]/5">
            <div className="bg-[#471320] px-6 py-6 text-white sm:px-8">
              <h2 id="visitor-title" className="text-xl font-bold">Visiting the school?</h2>
              <p className="mt-1 text-sm text-[#f3e5e9]">No account needed. Register your visit to get your entry pass.</p>
            </div>
            <nav aria-label="Visitor options" className="space-y-3 p-6 sm:p-8">
              <Link href="/visit" className="flex items-center gap-4 rounded-xl bg-[#82172a] p-4 text-white transition hover:bg-[#471320]">
                <ClipboardList className="h-6 w-6 shrink-0" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block font-semibold">Register as a new visitor</span><span className="mt-0.5 block text-sm text-[#f3e5e9]">First time visiting</span></span>
                <ArrowRight className="h-5 w-5 shrink-0" aria-hidden="true" />
              </Link>
              <Link href="/pre-register" className="flex items-center gap-4 rounded-xl border border-[#82172a] p-4 transition hover:bg-[#f3e5e9]">
                <ClipboardList className="h-6 w-6 shrink-0 text-[#82172a]" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block font-semibold text-[#471320]">Pre-register your visit</span><span className="mt-0.5 block text-sm text-gray-600">Fill in your details ahead of time</span></span>
                <ArrowRight className="h-5 w-5 shrink-0 text-[#82172a]" aria-hidden="true" />
              </Link>
              <Link href="/visit/returning" className="flex items-center gap-4 rounded-xl border border-[#f3e5e9] p-4 transition hover:bg-[#faf6f8]">
                <User className="h-6 w-6 shrink-0 text-[#82172a]" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block font-semibold text-[#471320]">Returning visitor</span><span className="mt-0.5 block text-sm text-gray-600">Quick entry for repeat visits</span></span>
                <ArrowRight className="h-5 w-5 shrink-0 text-[#82172a]" aria-hidden="true" />
              </Link>
              <Link href="/security/gate" className="flex items-center gap-4 rounded-xl border border-[#fecb55] bg-[#fffbea] p-4 transition hover:bg-[#fff3c4]">
                <QrCode className="h-6 w-6 shrink-0 text-[#471320]" aria-hidden="true" />
                <span className="min-w-0 flex-1"><span className="block font-semibold text-[#471320]">Security gate scanner</span><span className="mt-0.5 block text-sm text-gray-700">For guards on duty (sign-in required)</span></span>
                <ArrowRight className="h-5 w-5 shrink-0 text-[#471320]" aria-hidden="true" />
              </Link>
              <p className="pt-2 text-center text-xs text-gray-600">Have your phone ready. Camera and location access are needed during registration.</p>
            </nav>
          </section>
        </div>
      </div>

      <footer className="border-t border-[#f3e5e9] bg-white px-4 py-6 text-center text-xs text-gray-600"><p className="font-semibold text-[#471320]">Bantay-Agapay · AFGBMTS Visitor Monitoring &amp; Campus Wayfinding</p><p className="mt-1">Lias, Marilao, Bulacan</p></footer>
    </main>
  )
}
