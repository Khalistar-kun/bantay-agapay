import { createClient } from "@supabase/supabase-js"
import { NextRequest, NextResponse } from "next/server"
import { verifyStaff } from "@/lib/auth/verifyStaff"
import bcrypt from "bcryptjs"
import { escapeLike, normalizeStaffName, parseStaffPhone, staffPasswordProblem } from "@/lib/auth/staffInput"

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function crossOrigin(request: NextRequest) {
  const origin = request.headers.get("origin")
  return origin && origin !== request.nextUrl.origin
    ? NextResponse.json({ error: "Cross-origin request denied" }, { status: 403 }) : null
}

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  process.env.SUPABASE_SERVICE_ROLE_KEY || ""
)

export async function GET() {
  const staff = await verifyStaff()

  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id, full_name, phone_number, position, role, active, status, created_at, photo_path")
    .order("created_at", { ascending: false })

  if (error) {
    console.error("Personnel list error:", error)
    return NextResponse.json({ error: "Could not load personnel records" }, { status: 500 })
  }

  const personnel = await Promise.all(
    (data || []).map(async (p) => {
      let photoUrl: string | null = null
      if (p.photo_path) {
        const { data: signed } = await supabase.storage.from("staff-photos").createSignedUrl(p.photo_path, 300)
        photoUrl = signed?.signedUrl || null
      }
      const { photo_path, ...rest } = p
      return { ...rest, photoUrl }
    })
  )

  return NextResponse.json({ personnel })
}

export async function POST(request: NextRequest) {
  const blocked = crossOrigin(request)
  if (blocked) return blocked
  const staff = await verifyStaff()

  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  const { phoneNumber, password, role, position } = body
  const fullName = normalizeStaffName(body.fullName)

  if (!fullName || !phoneNumber || !password || !role) {
    return NextResponse.json({ error: "All fields are required" }, { status: 400 })
  }

  if (fullName.length > 200) {
    return NextResponse.json({ error: "Full name is too long" }, { status: 400 })
  }

  if (role !== "ADMIN" && role !== "SECURITY") {
    return NextResponse.json({ error: "Invalid role" }, { status: 400 })
  }

  const passwordProblem = staffPasswordProblem(password)
  if (passwordProblem) {
    return NextResponse.json({ error: passwordProblem }, { status: 400 })
  }

  const normalized = parseStaffPhone(phoneNumber)
  if (!normalized) {
    return NextResponse.json({ error: "Enter a valid Philippine mobile number (09XXXXXXXXX)" }, { status: 400 })
  }

  // Names are a login identifier; two staff with the same name could never sign in by name.
  const { data: sameName } = await supabase.from("profiles").select("id").ilike("full_name", escapeLike(fullName)).limit(1)
  if (sameName && sameName.length > 0) {
    return NextResponse.json({ error: "A staff member with this name already exists. Add a middle initial or suffix to distinguish them." }, { status: 409 })
  }

  const passwordHash = await bcrypt.hash(password, 10)

  const { error } = await supabase.from("profiles").insert({
    full_name: fullName,
    position: role === "ADMIN" && typeof position === "string" ? position.trim().slice(0,120) : null,
    phone_number: normalized,
    password_hash: passwordHash,
    role,
    status: "APPROVED",
    active: true,
  })

  if (error) {
    if (error.code === "23505") {
      return NextResponse.json({ error: "An account with this phone number already exists" }, { status: 409 })
    }
    console.error("Personnel create error:", error)
    return NextResponse.json({ error: "Could not create the account. Check that the latest database migrations are applied." }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}

export async function PATCH(request: NextRequest) {
  const blocked = crossOrigin(request)
  if (blocked) return blocked
  const staff = await verifyStaff()

  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  const { profileId, role, active, status, position } = body

  if (typeof profileId !== "string" || !UUID.test(profileId)) {
    return NextResponse.json({ error: "Missing or invalid profileId" }, { status: 400 })
  }

  if (active !== undefined && typeof active !== "boolean") {
    return NextResponse.json({ error: "Invalid active flag" }, { status: 400 })
  }

  // An administrator must not lock themselves (and possibly everyone) out.
  if (profileId === staff.profileId &&
      ((role !== undefined && role !== "ADMIN") || active === false || (status !== undefined && status !== "APPROVED"))) {
    return NextResponse.json({ error: "You cannot demote, deactivate or reject your own account" }, { status: 400 })
  }

  if (role && role !== "ADMIN" && role !== "SECURITY") {
    return NextResponse.json({ error: "Invalid role" }, { status: 400 })
  }

  if (status && status !== "APPROVED" && status !== "REJECTED" && status !== "PENDING") {
    return NextResponse.json({ error: "Invalid status" }, { status: 400 })
  }

  const update: Record<string, unknown> = {}
  if (role !== undefined) update.role = role
  if (active !== undefined) update.active = active
  if (status !== undefined) update.status = status
  if (position !== undefined && typeof position === "string" && position.length <= 120) update.position = position.trim()

  if (Object.keys(update).length === 0) {
    return NextResponse.json({ error: "Nothing to update" }, { status: 400 })
  }

  const { data: updated, error } = await supabase.from("profiles").update(update).eq("id", profileId).select("id")

  if (error) {
    console.error("Personnel update error:", error)
    return NextResponse.json({ error: "Could not update the staff record" }, { status: 500 })
  }
  if (!updated || updated.length === 0) {
    return NextResponse.json({ error: "Staff record not found" }, { status: 404 })
  }

  if (active === false || status === "REJECTED" || status === "PENDING") {
    await supabase.from("staff_sessions").delete().eq("profile_id", profileId)
  }

  return NextResponse.json({ success: true })
}
