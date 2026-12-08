import { createClient } from "@supabase/supabase-js"
import { NextRequest, NextResponse } from "next/server"
import bcrypt from "bcryptjs"
import { escapeLike, normalizeStaffName, parseStaffPhone, staffPasswordProblem } from "@/lib/auth/staffInput"

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  process.env.SUPABASE_SERVICE_ROLE_KEY || ""
)

export async function POST(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const origin = request.headers.get("origin")
  if (origin && origin !== request.nextUrl.origin) {
    return NextResponse.json({ error: "Cross-origin request denied" }, { status: 403 })
  }
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 })
  }
  const { phoneNumber, password } = body
  const fullName = normalizeStaffName(body.fullName)

  if (!fullName || !phoneNumber || !password) {
    return NextResponse.json({ error: "All fields are required" }, { status: 400 })
  }

  if (fullName.length > 200) {
    return NextResponse.json({ error: "Full name is too long" }, { status: 400 })
  }

  const passwordProblem = staffPasswordProblem(password)
  if (passwordProblem) {
    return NextResponse.json({ error: passwordProblem }, { status: 400 })
  }

  const normalized = parseStaffPhone(phoneNumber)
  if (!normalized) {
    return NextResponse.json({ error: "Enter a valid Philippine mobile number (09XXXXXXXXX)" }, { status: 400 })
  }

  const { data: invite, error: inviteError } = await supabase
    .from("staff_invites")
    .select("role, used_at, expires_at")
    .eq("token", token)
    .single()

  if (inviteError || !invite) {
    return NextResponse.json({ error: "Invalid invite link" }, { status: 404 })
  }

  if (invite.used_at) {
    return NextResponse.json({ error: "This invite link has already been used" }, { status: 410 })
  }

  if (new Date(invite.expires_at) < new Date()) {
    return NextResponse.json({ error: "This invite link has expired" }, { status: 410 })
  }

  const { data: sameName } = await supabase.from("profiles").select("id").ilike("full_name", escapeLike(fullName)).limit(1)
  if (sameName && sameName.length > 0) {
    return NextResponse.json({ error: "A staff member with this name already exists. Add a middle initial or suffix to distinguish yourself." }, { status: 409 })
  }

  const passwordHash = await bcrypt.hash(password, 10)

  const { data: newProfile, error: createError } = await supabase
    .from("profiles")
    .insert({
      full_name: fullName,
      phone_number: normalized,
      password_hash: passwordHash,
      role: invite.role,
      status: "PENDING",
      active: true,
    })
    .select("id")
    .single()

  if (createError || !newProfile) {
    if (createError?.code === "23505") {
      return NextResponse.json({ error: "An account with this phone number already exists" }, { status: 409 })
    }
    console.error("Self-registration error:", createError)
    return NextResponse.json({ error: "Failed to create account" }, { status: 500 })
  }

  // Mark the invite used now, atomically guarding against a second concurrent
  // submission racing to use the same token.
  const { error: consumeError, count } = await supabase
    .from("staff_invites")
    .update({ used_at: new Date().toISOString(), used_by_profile_id: newProfile.id }, { count: "exact" })
    .eq("token", token)
    .is("used_at", null)

  if (consumeError || count === 0) {
    // Someone else used this invite in the same instant; roll back the profile we just created.
    await supabase.from("profiles").delete().eq("id", newProfile.id)
    return NextResponse.json({ error: "This invite link has already been used" }, { status: 410 })
  }

  return NextResponse.json({ success: true })
}
