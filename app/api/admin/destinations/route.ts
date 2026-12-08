import { createClient } from "@supabase/supabase-js"
import { NextRequest, NextResponse } from "next/server"
import { verifyStaff } from "@/lib/auth/verifyStaff"
import { point } from "@/lib/wayfinding"

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL || "",
  process.env.SUPABASE_SERVICE_ROLE_KEY || ""
)

export async function GET() {
  const staff = await verifyStaff()

  if (!staff) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { data, error } = await supabase.from("destinations").select("*").order("name")

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ destinations: data || [] })
}

export async function POST(request: NextRequest) {
  const staff = await verifyStaff()

  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { name, category, building, floor, room, description, landmark, directions, latitude, longitude } =
    await request.json()

  if (!name) {
    return NextResponse.json({ error: "Name is required" }, { status: 400 })
  }

  const { error } = await supabase.from("destinations").insert({
    name,
    category: category || null,
    building: building || null,
    floor: floor || null,
    room: room || null,
    description: description || null,
    landmark: landmark || null,
    directions: directions || null,
    latitude: latitude ?? null,
    longitude: longitude ?? null,
    active: true,
  })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ success: true })
}

export async function PATCH(request: NextRequest) {
  const staff = await verifyStaff()

  if (!staff || staff.role !== "ADMIN") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id, active, map_x, map_y, description, landmark } = await request.json()

  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 })
  }

  const update: Record<string, unknown> = {}
  if (active !== undefined) {
    // Strict boolean: a malformed value must never silently deactivate a destination.
    if (typeof active !== "boolean") return NextResponse.json({ error: "Invalid active flag" }, { status: 400 })
    update.active = active
  }
  if (map_x !== undefined || map_y !== undefined) {
    // Pins are integer pixels on the campus map image; reject swapped/out-of-range/partial values.
    const pin = point({ x: map_x, y: map_y })
    if (!pin) return NextResponse.json({ error: "Invalid map position" }, { status: 400 })
    update.map_x = pin.x
    update.map_y = pin.y
  }
  // Building notes shown to visitors when they choose this destination during pre-registration.
  for (const [key, value, max] of [["description", description, 1000], ["landmark", landmark, 300]] as const) {
    if (value === undefined) continue
    if (value !== null && typeof value !== "string") {
      return NextResponse.json({ error: `Invalid ${key}` }, { status: 400 })
    }
    const text = typeof value === "string" ? value.trim() : ""
    if (text.length > max) return NextResponse.json({ error: `${key} is too long (max ${max} characters)` }, { status: 400 })
    update[key] = text || null
  }
  if (!Object.keys(update).length) return NextResponse.json({ error: "Nothing to update" }, { status: 400 })

  const { data: updated, error } = await supabase.from("destinations").update(update).eq("id", id).select("id")

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  // An update that matched no row used to report success, so a pin/activation silently did nothing.
  if (!updated || updated.length === 0) {
    return NextResponse.json({ error: "Destination not found" }, { status: 404 })
  }

  return NextResponse.json({ success: true })
}
