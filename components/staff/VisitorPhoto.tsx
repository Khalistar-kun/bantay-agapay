"use client"

import { useEffect, useState } from "react"

/**
 * Registered visitor photograph for staff screens, with an explicit failure state.
 * When the photo is missing or fails to load, staff are told plainly that visual
 * identity verification cannot be completed; nothing silently falls back to a
 * generic avatar that could be mistaken for verification.
 */
export function VisitorPhoto({ src, alt, size = "large" }: { src: string | null; alt: string; size?: "large" | "medium" | "small" }) {
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => { setFailed(false); setAttempt(0) }, [src])
  const box = size === "large" ? "aspect-square w-full max-w-[320px]" : size === "medium" ? "size-20 shrink-0" : "size-12 shrink-0"
  if (!src || failed) {
    if (size !== "large") {
      return <span role="img" aria-label="No registered photo"
        className={box + " grid place-items-center rounded-xl bg-amber-50 p-1 text-center text-[10px] font-semibold leading-tight text-amber-900"}>
        No photo
      </span>
    }
    return <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <strong className="block">Registered photo unavailable</strong>
      Visual identity verification cannot be completed. Do not treat this visitor as photo-verified.
      {src && <button type="button" className="mt-2 block font-bold underline"
        onClick={() => { setFailed(false); setAttempt(a => a + 1) }}>Retry loading photo</button>}
    </div>
  }
  const url = src + (attempt ? (src.includes("?") ? "&" : "?") + "r=" + attempt : "")
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} loading="lazy" onError={() => setFailed(true)}
    className={box + " rounded-xl object-cover " + (size === "large" ? "border-2 border-[#82172a]" : "border border-rose-200")} />
}
