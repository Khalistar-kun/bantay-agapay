import { NextRequest, NextResponse } from "next/server"
import { verifyStaff } from "@/lib/auth/verifyStaff"
import { schoolDb, noStore } from "@/lib/server/client-compliance-db"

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
        .select("id,reference_number,full_name,contact_number,visitor_type,purpose,status,submitted_at,visitor_photo_path,destinations(name)")
        .order("submitted_at", { ascending: false }).limit(50)
      if (q) query = query.or(`full_name.ilike.%${q}%,contact_number.ilike.%${q}%,reference_number.ilike.%${q}%`)
      const { data, error } = await query
      if (error) throw error
      return NextResponse.json({
        registrations: (data || []).map(r => ({
          id: r.id, reference_number: r.reference_number, full_name: r.full_name,
          contact_number: r.contact_number, visitor_type: r.visitor_type, purpose: r.purpose,
          status: r.status, submitted_at: r.submitted_at,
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
