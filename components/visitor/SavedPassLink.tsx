"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { readSavedPass } from "@/lib/saved-pass"

/** Shows a link back to the visitor's QR pass on this device (the pass itself lives on the server). */
export function SavedPassLink() {
  const [saved, setSaved] = useState<{ token: string; reference: string } | null>(null)
  useEffect(() => { setSaved(readSavedPass()) }, [])
  if (!saved) return null
  return <Link href={"/pass/" + encodeURIComponent(saved.token)}
    className="block rounded-xl border border-[#82172a] px-5 py-3 text-center text-sm font-semibold text-[#82172a]">
    Open my saved QR pass{saved.reference ? " (" + saved.reference + ")" : ""}
  </Link>
}
