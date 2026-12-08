"use client"

import { useState, useEffect, useCallback } from "react"
import Link from "next/link"
import { VisitorPhoto } from "@/components/staff/VisitorPhoto"

interface VisitorRecord {
  id: string
  full_name: string
  contact_number: string
  visitor_type: string
  created_at: string
  visit_count: number
  last_status: string | null
  photoUrl: string | null
}
interface RegistrationRecord {
  id: string
  reference_number: string
  full_name: string
  contact_number: string
  visitor_type: string
  purpose: string
  status: string
  submitted_at: string
  expires_at: string
  expired: boolean
  destination: string
  photoUrl: string | null
}
type View = "registrations" | "visitors"

export default function VisitorRecordsPage() {
  const [view, setView] = useState<View>("registrations")
  const [visitors, setVisitors] = useState<VisitorRecord[]>([])
  const [registrations, setRegistrations] = useState<RegistrationRecord[]>([])
  const [query, setQuery] = useState("")
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")

  const fetchRecords = useCallback(async (v: View, q: string) => {
    setLoading(true)
    setError("")
    try {
      const params = new URLSearchParams({ view: v })
      if (q) params.set("q", q)
      const res = await fetch("/api/admin/visitors?" + params.toString(), { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || "Could not load visitor records")
      if (v === "registrations") setRegistrations(data.registrations || [])
      else setVisitors(data.visitors || [])
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load visitor records")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void fetchRecords(view, query) }, [view]) // eslint-disable-line react-hooks/exhaustive-deps

  const [busyId, setBusyId] = useState("")
  async function passAction(id: string, action: "invalidate" | "extend") {
    let note = ""
    if (action === "invalidate") {
      note = (window.prompt("Why is this pass being invalidated? (recorded in the audit log)") || "").trim()
      if (note.length < 3) return
    } else if (!window.confirm("Extend this pass by 24 hours?")) return
    setBusyId(id); setError("")
    try {
      const res = await fetch("/api/admin/visitors", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action, note }) })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || "The pass could not be updated")
      await fetchRecords("registrations", query)
    } catch (err) {
      setError(err instanceof Error ? err.message : "The pass could not be updated")
    } finally { setBusyId("") }
  }

  const [notice, setNotice] = useState("")
  async function resetPin(key: string, target: { id?: string; contactNumber?: string }, number: string) {
    if (!window.confirm("Reset the returning-visitor PIN for " + number + "? The visitor will register normally and can set a new PIN. This is recorded in the audit log.")) return
    setBusyId(key); setError(""); setNotice("")
    try {
      const res = await fetch("/api/admin/visitors", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...target, action: "reset_pin" }) })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || "The PIN could not be reset")
      setNotice(data.hadPin ? "PIN reset for " + number + "." : "No PIN was set for " + number + "; any sign-in lock was cleared.")
    } catch (err) {
      setError(err instanceof Error ? err.message : "The PIN could not be reset")
    } finally { setBusyId("") }
  }

  const tab = (v: View, label: string) => (
    <button type="button" onClick={() => setView(v)} aria-pressed={view === v}
      className={"rounded-full px-4 py-2 text-sm font-semibold " + (view === v ? "bg-[#82172a] text-white" : "bg-white text-[#82172a] border border-[#e3c6cf]")}>
      {label}
    </button>
  )
  const list = view === "registrations" ? registrations : visitors

  return (
    <div className="min-h-screen bg-gray-50">
      <nav className="bg-white border-b border-gray-200">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
          <div className="flex justify-between items-center">
            <h1 className="text-2xl font-bold text-gray-900">Bantay-Agapay Admin</h1>
            <Link href="/admin" className="text-primary-600 hover:text-primary-800">← Back to Dashboard</Link>
          </div>
        </div>
      </nav>

      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        <h2 className="text-3xl font-bold text-gray-900 mb-2">Visitor Records</h2>
        <p className="text-gray-600 mb-4">Online registrations and admitted visitors, with the photograph captured at registration.</p>
        <div className="mb-4 flex flex-wrap gap-2">
          {tab("registrations", "Online registrations")}
          {tab("visitors", "Admitted visitors")}
        </div>

        <form onSubmit={e => { e.preventDefault(); void fetchRecords(view, query) }} className="flex flex-col gap-3 mb-6 sm:flex-row">
          <input type="text" value={query} onChange={(e) => setQuery(e.target.value)}
            placeholder={view === "registrations" ? "Search name, phone or reference" : "Search by name or phone number"}
            className="flex-1 px-4 py-2 border border-gray-300 rounded-lg text-[16px] focus:ring-primary-500 focus:border-primary-500" />
          <button type="submit" className="px-6 py-2 bg-[#82172a] text-white rounded-lg font-semibold">Search</button>
        </form>

        {notice && <p role="status" className="mb-4 rounded-xl bg-green-50 p-4 text-sm text-green-900">{notice}</p>}
        {error && <p role="alert" className="mb-4 rounded-xl bg-red-50 p-4 text-sm text-red-900">{error}</p>}
        {loading ? (
          <div className="text-center py-12">
            <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
          </div>
        ) : list.length === 0 ? (
          <div className="bg-white rounded-lg shadow-md p-12 text-center text-gray-500">No records found</div>
        ) : view === "registrations" ? (
          <div className="bg-white rounded-lg shadow-md divide-y">
            {registrations.map(r => (
              <div key={r.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="flex min-w-0 items-center gap-4">
                  <VisitorPhoto size="medium" src={r.photoUrl} alt={"Registered photo of " + r.full_name} />
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-gray-900">{r.full_name}</p>
                    <p className="text-sm text-gray-500">{r.contact_number} · {r.visitor_type}</p>
                    <p className="text-sm text-gray-600">{r.purpose}{r.destination ? " · " + r.destination : ""}</p>
                    <p className="text-xs text-gray-500">{r.reference_number} · {new Date(r.submitted_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</p>
                  </div>
                </div>
                <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                  <span className={"rounded-full px-3 py-1 text-xs font-bold " + (r.status === "NEEDS_REVIEW" ? "bg-red-100 text-red-900" : "bg-[#f3e5e9] text-[#82172a]")}>
                    {r.expired && (r.status === "PRE_REGISTERED" || r.status === "NEEDS_REVIEW") ? "EXPIRED" : r.status.replace(/_/g, " ")}
                  </span>
                  {(r.status === "PRE_REGISTERED" || r.status === "NEEDS_REVIEW") && <>
                    <p className="text-xs text-gray-500">{r.expired ? "Expired" : "Valid until"} {new Date(r.expires_at).toLocaleString("en-PH", { timeZone: "Asia/Manila" })}</p>
                    <div className="flex gap-3 text-sm font-semibold">
                      <button type="button" disabled={busyId === r.id} onClick={() => void passAction(r.id, "extend")} className="text-[#82172a] underline disabled:opacity-50">Extend 24h</button>
                      <button type="button" disabled={busyId === r.id} onClick={() => void passAction(r.id, "invalidate")} className="text-red-800 underline disabled:opacity-50">Invalidate pass</button>
                    </div></>}
                  <button type="button" disabled={busyId === "pin-" + r.id} onClick={() => void resetPin("pin-" + r.id, { id: r.id }, r.contact_number)} className="text-sm font-semibold text-[#82172a] underline disabled:opacity-50">Reset PIN</button>
                  {(r.status === "PRE_REGISTERED" || r.status === "NEEDS_REVIEW") &&
                    <Link href={"/security/gate?id=" + encodeURIComponent(r.id)} className="text-sm font-semibold text-[#82172a] underline">
                      {r.status === "NEEDS_REVIEW" ? "Review & approve" : "Open record"}
                    </Link>}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="bg-white rounded-lg shadow-md divide-y">
            {visitors.map((v) => (
              <div key={v.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div className="flex min-w-0 items-center gap-4">
                  <VisitorPhoto size="medium" src={v.photoUrl} alt={"Registered photo of " + v.full_name} />
                  <div className="min-w-0">
                    <p className="break-words font-semibold text-gray-900">{v.full_name}</p>
                    <p className="text-sm text-gray-500">{v.contact_number}</p>
                    <p className="text-sm text-gray-600 mt-1">{v.visitor_type}</p>
                  </div>
                </div>
                <div className="text-sm text-gray-500 sm:text-right">
                  <p>{v.visit_count} visit{v.visit_count === 1 ? "" : "s"}</p>
                  {v.last_status && <p className="mt-1">Last status: {v.last_status}</p>}
                  <button type="button" disabled={busyId === "pin-" + v.id} onClick={() => void resetPin("pin-" + v.id, { contactNumber: v.contact_number }, v.contact_number)} className="mt-1 font-semibold text-[#82172a] underline disabled:opacity-50">Reset PIN</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
