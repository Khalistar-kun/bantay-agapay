import { NextRequest, NextResponse } from "next/server"
import { verifyStaff } from "@/lib/auth/verifyStaff"
import { schoolDb, noStore, denyCrossOrigin } from "@/lib/server/client-compliance-db"
import { isPassExpired, PASS_EXTENSION_MS } from "@/lib/pass-expiry"
import { PHONE } from "@/lib/client-compliance"
import { resetPin } from "@/lib/server/returning-pin"

export const dynamic = "force-dynamic"

/** Strip characters that have meaning inside a PostgREST `or=` filter. */
function searchTerm(raw: string | null): string {
  return (raw || "").replace(/[,()%*\\:"']/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
}

/**
 * Admin visitor records (beta feedback #3).
 * view=registrations → pre-registrations submitted online (including ones not yet admitted),
 * view=visitors (default) → admitted visitor records with visit counts.
 * Every row carries a staff-only photo URL resolved from that exact record.
 */
export async function GET(request: NextRequest) {
  const staff = await verifyStaff()
  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const q = searchTerm(request.nextUrl.searchParams.get("q"))
  const view = request.nextUrl.searchParams.get("view") === "registrations" ? "registrations" : "visitors"
  try {
    const db = schoolDb()
    if (view === "registrations") {
      let query = db.from("pre_registrations")
        .select("id,reference_number,full_name,contact_number,visitor_type,purpose,status,submitted_at,expires_at,visitor_photo_path,destinations(name)")
        .order("submitted_at", { ascending: false }).limit(50)
      if (q) query = query.or(`full_name.ilike.%${q}%,contact_number.ilike.%${q}%,reference_number.ilike.%${q}%`)
      const { data, error } = await query
      if (error) throw error
      return NextResponse.json({
        registrations: (data || []).map(r => ({
          id: r.id, reference_number: r.reference_number, full_name: r.full_name,
          contact_number: r.contact_number, visitor_type: r.visitor_type, purpose: r.purpose,
          status: r.status, submitted_at: r.submitted_at, expires_at: r.expires_at,
          expired: isPassExpired(r.expires_at),
          destination: (r.destinations as unknown as { name: string } | null)?.name || "",
          photoUrl: r.visitor_photo_path ? "/api/staff/visitor-photo?pr=" + r.id : null,
        })),
      }, { headers: noStore })
    }
    let visitorQuery = db.from("visitors")
      .select("id, full_name, contact_number, visitor_type, created_at, face_reference_path")
      .order("created_at", { ascending: false }).limit(50)
    if (q) visitorQuery = visitorQuery.or(`full_name.ilike.%${q}%,contact_number.ilike.%${q}%`)
    const { data: visitors, error } = await visitorQuery
    if (error) throw error
    if (!visitors?.length) return NextResponse.json({ visitors: [] }, { headers: noStore })
    const { data: visits } = await db.from("visits")
      .select("visitor_id, status, registration_time")
      .in("visitor_id", visitors.map(v => v.id))
      .order("registration_time", { ascending: true })
    const counts: Record<string, number> = {}
    const last: Record<string, string> = {}
    for (const v of visits || []) {
      counts[v.visitor_id] = (counts[v.visitor_id] || 0) + 1
      last[v.visitor_id] = v.status // ascending order → final assignment is the latest visit
    }
    return NextResponse.json({
      visitors: visitors.map(({ face_reference_path, ...v }) => ({
        ...v,
        visit_count: counts[v.id] || 0,
        last_status: last[v.id] || null,
        photoUrl: face_reference_path ? "/api/staff/visitor-photo?visitor=" + v.id : null,
      })),
    }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: "Visitor records are unavailable" }, { status: 500, headers: noStore })
  }
}

/**
 * Pass validity controls (admin only, server-enforced, audited).
 * action "invalidate": a not-yet-admitted pass is closed (status DENIED) so its QR can no longer admit anyone.
 * action "extend": a not-yet-admitted pass gets PASS_EXTENSION_MS more time, counted from the later of now
 * and its current expiry. Admitted / exited / denied passes cannot be changed here.
 */
export async function PATCH(request: NextRequest) {
  const denied = denyCrossOrigin(request)
  if (denied) return denied
  const staff = await verifyStaff()
  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  let body: { id?: unknown; action?: unknown; note?: unknown; contactNumber?: unknown }
  try { body = await request.json() } catch { return NextResponse.json({ error: "Invalid request" }, { status: 400 }) }
  const id = typeof body.id === "string" ? body.id : ""
  if (body.action === "reset_pin") return resetVisitorPin(staff.profileId, id, body.contactNumber)
  const action = body.action === "invalidate" || body.action === "extend" ? body.action : ""
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : ""
  if (!/^[0-9a-f-]{36}$/i.test(id) || !action) {
    return NextResponse.json({ error: "A registration and a valid action are required" }, { status: 400 })
  }
  if (action === "invalidate" && note.length < 3) {
    return NextResponse.json({ error: "Record why this pass is being invalidated" }, { status: 400 })
  }
  try {
    const db = schoolDb()
    const { data: pr } = await db.from("pre_registrations").select("id,status,expires_at").eq("id", id).maybeSingle()
    if (!pr) return NextResponse.json({ error: "Registration not found" }, { status: 404, headers: noStore })
    if (pr.status !== "PRE_REGISTERED" && pr.status !== "NEEDS_REVIEW" && pr.status !== "EXPIRED") {
      return NextResponse.json({ error: "Only a pass that has not been used for entry can be changed" }, { status: 409, headers: noStore })
    }
    const now = Date.now()
    if (action === "invalidate") {
      if (pr.status === "EXPIRED") return NextResponse.json({ error: "This pass is already closed" }, { status: 409, headers: noStore })
      const { data: saved } = await db.from("pre_registrations")
        .update({ status: "DENIED", denial_reason: "Pass invalidated by administrator: " + note, reviewed_by: staff.profileId, reviewed_at: new Date(now).toISOString() })
        .eq("id", id).in("status", ["PRE_REGISTERED", "NEEDS_REVIEW"]).select("id").maybeSingle()
      if (!saved) return NextResponse.json({ error: "The registration changed. Reload and try again." }, { status: 409, headers: noStore })
      await db.from("audit_logs").insert({ user_id: staff.profileId, action: "PASS_INVALIDATED", entity_type: "pre_registration", entity_id: id, metadata: { note } })
      return NextResponse.json({ success: true, status: "DENIED" }, { headers: noStore })
    }
    if (pr.status === "EXPIRED") return NextResponse.json({ error: "A closed pass cannot be extended. Ask the visitor to register again." }, { status: 409, headers: noStore })
    const base = isPassExpired(pr.expires_at, now) ? now : new Date(pr.expires_at).getTime()
    const expiresAt = new Date(base + PASS_EXTENSION_MS).toISOString()
    const { data: saved } = await db.from("pre_registrations").update({ expires_at: expiresAt })
      .eq("id", id).in("status", ["PRE_REGISTERED", "NEEDS_REVIEW"]).select("id").maybeSingle()
    if (!saved) return NextResponse.json({ error: "The registration changed. Reload and try again." }, { status: 409, headers: noStore })
    await db.from("audit_logs").insert({ user_id: staff.profileId, action: "PASS_EXTENDED", entity_type: "pre_registration", entity_id: id, metadata: { previous: pr.expires_at, expires_at: expiresAt } })
    return NextResponse.json({ success: true, expiresAt }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: "The pass could not be updated" }, { status: 500, headers: noStore })
  }
}

/**
 * Admin "Reset PIN" for a visitor's number (forgotten PIN / suspected misuse): deletes the PIN record and its
 * lockout counters. The visitor then registers normally and may set a new PIN. Audited without any PIN data.
 * The number comes from a registration id, or directly (visitor records list).
 */
async function resetVisitorPin(staffId: string, id: string, contactNumber: unknown) {
  try {
    const db = schoolDb()
    let phone = ""
    if (/^[0-9a-f-]{36}$/i.test(id)) {
      const { data: pr } = await db.from("pre_registrations").select("contact_number").eq("id", id).maybeSingle()
      if (!pr) return NextResponse.json({ error: "Registration not found" }, { status: 404, headers: noStore })
      phone = pr.contact_number
    } else if (typeof contactNumber === "string" && PHONE.test(contactNumber)) phone = contactNumber
    if (!phone) return NextResponse.json({ error: "A registration or a valid mobile number is required" }, { status: 400, headers: noStore })
    const hadPin = await resetPin(db, phone)
    await db.from("audit_logs").insert({
      user_id: staffId, action: "VISITOR_PIN_RESET", entity_type: "pre_registration",
      entity_id: /^[0-9a-f-]{36}$/i.test(id) ? id : null, metadata: { contact_last4: phone.slice(-4), had_pin: hadPin }
    })
    return NextResponse.json({ success: true, hadPin }, { headers: noStore })
  } catch {
    return NextResponse.json({ error: "The PIN could not be reset" }, { status: 500, headers: noStore })
  }
}
