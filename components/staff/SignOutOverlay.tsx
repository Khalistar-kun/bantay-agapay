"use client"

import { useCallback, useState } from "react"
import { useRouter } from "next/navigation"
import { Check, ShieldCheck } from "lucide-react"

export type SignOutPhase = "idle" | "working" | "done"

/**
 * Staff sign-out with a short, branded animation. The session is ended on the server first
 * (POST /api/auth/logout); the animation only gives the person visible confirmation, then they land on
 * /login?signedout=1. The redirect happens even if the request fails, so nobody is left on a dashboard.
 */
export function useSignOut() {
  const router = useRouter()
  const [phase, setPhase] = useState<SignOutPhase>("idle")
  const signOut = useCallback(async () => {
    if (phase !== "idle") return
    setPhase("working")
    const minimum = new Promise(resolve => setTimeout(resolve, 900))
    try {
      await Promise.all([fetch("/api/auth/logout", { method: "POST" }), minimum])
    } catch {
      await minimum
    }
    setPhase("done")
    setTimeout(() => router.replace("/login?signedout=1"), 800)
  }, [phase, router])
  return { phase, signOut }
}

export function SignOutOverlay({ phase }: { phase: SignOutPhase }) {
  if (phase === "idle") return null
  const done = phase === "done"
  return (
    <div role="status" aria-live="polite"
      className="ba-fade-in fixed inset-0 z-[100] grid place-items-center bg-gradient-to-br from-[#aa2343] via-[#82172a] to-[#471320] px-6 text-center text-white">
      <div className="flex flex-col items-center">
        <div className="relative grid size-24 place-items-center">
          {!done && <span aria-hidden="true" className="ba-spin absolute inset-0 rounded-full border-4 border-white/25 border-t-[#fecb55]" />}
          <span className={"grid size-16 place-items-center rounded-full bg-white/10 " + (done ? "ba-pop" : "ba-pulse")}>
            {done ? <Check className="size-9 text-[#fecb55]" aria-hidden="true" /> : <ShieldCheck className="size-9" aria-hidden="true" />}
          </span>
        </div>
        <p className="mt-6 text-xl font-extrabold tracking-tight">{done ? "You're signed out" : "Signing you out…"}</p>
        <p className="mt-1 text-sm text-rose-100">{done ? "Thank you for keeping the campus safe." : "Ending your secure session."}</p>
      </div>
    </div>
  )
}

/** Shown after a successful staff sign-in, just before the redirect to the dashboard. */
export function SignInOverlay({ show, destination }: { show: boolean; destination: string }) {
  if (!show) return null
  return (
    <div role="status" aria-live="polite"
      className="ba-fade-in fixed inset-0 z-[100] grid place-items-center bg-gradient-to-br from-[#aa2343] via-[#82172a] to-[#471320] px-6 text-center text-white">
      <div className="flex flex-col items-center">
        <div className="relative grid size-24 place-items-center">
          <span aria-hidden="true" className="ba-spin absolute inset-0 rounded-full border-4 border-white/25 border-t-[#fecb55]" />
          <span className="ba-pop grid size-16 place-items-center rounded-full bg-white/10">
            <Check className="size-9 text-[#fecb55]" aria-hidden="true" />
          </span>
        </div>
        <p className="mt-6 text-xl font-extrabold tracking-tight">Welcome back</p>
        <p className="mt-1 text-sm text-rose-100">Taking you to the {destination}…</p>
      </div>
    </div>
  )
}
