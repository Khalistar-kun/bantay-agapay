import { NextRequest, NextResponse } from 'next/server'
import { verifyStaff } from '@/lib/auth/verifyStaff'
import { schoolDb, noStore } from '@/lib/server/client-compliance-db'
import { UUID } from '@/lib/client-compliance'

export const dynamic = 'force-dynamic'

/**
 * Staff-only visitor photo for arrival/exit verification and admin records
 * (beta feedback #3 and #10).
 *
 * The photo is resolved from the exact record being reviewed:
 *   ?pr=<pre_registration id> | ?visit=<visit id> | ?visitor=<visitor id>
 * Callers never supply a storage path, so a reviewer cannot be shown an unrelated
 * photograph, and there is no short-lived signed URL that expires while the guard is
 * still comparing the person at the gate. Access ends when the staff session ends.
 */
export async function GET(req: NextRequest) {
  const staff = await verifyStaff()
  if (!staff) return NextResponse.json({ error: 'Staff login required' }, { status: 401, headers: noStore })
  const params = req.nextUrl.searchParams
  const kinds = (['pr', 'visit', 'visitor'] as const).filter(k => params.get(k))
  if (kinds.length !== 1) return NextResponse.json({ error: 'Specify exactly one record' }, { status: 400, headers: noStore })
  const kind = kinds[0]
  const id = params.get(kind) || ''
  if (!UUID.test(id)) return NextResponse.json({ error: 'Invalid record id' }, { status: 400, headers: noStore })
  try {
    const db = schoolDb()
    let path: string | null = null
    if (kind === 'pr') {
      const { data, error } = await db.from('pre_registrations').select('visitor_photo_path').eq('id', id).maybeSingle()
      if (error) throw error
      path = data?.visitor_photo_path || null
    } else if (kind === 'visitor') {
      const { data, error } = await db.from('visitors').select('face_reference_path').eq('id', id).maybeSingle()
      if (error) throw error
      path = data?.face_reference_path || null
    } else {
      const { data, error } = await db.from('visits').select('visitors(face_reference_path)').eq('id', id).maybeSingle()
      if (error) throw error
      path = (data?.visitors as unknown as { face_reference_path: string | null } | null)?.face_reference_path || null
      if (!path) {
        // Admitted pre-registrations keep the registration photo on pre_registrations.
        const pr = await db.from('pre_registrations').select('visitor_photo_path').eq('visit_id', id).maybeSingle()
        if (pr.error) throw pr.error
        path = pr.data?.visitor_photo_path || null
      }
    }
    if (!path) return NextResponse.json({ error: 'No photograph is stored for this record' }, { status: 404, headers: noStore })
    const file = await db.storage.from('visitor-faces').download(path)
    if (file.error || !file.data) {
      return NextResponse.json({ error: 'The stored photograph could not be found' }, { status: 404, headers: noStore })
    }
    const bytes = Buffer.from(await file.data.arrayBuffer())
    const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? 'image/png'
      : bytes[0] === 0x52 && bytes[1] === 0x49 ? 'image/webp' : 'image/jpeg'
    return new NextResponse(bytes, {
      status: 200,
      headers: {
        'Content-Type': type,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'",
      },
    })
  } catch {
    return NextResponse.json({ error: 'Photo service unavailable' }, { status: 503, headers: noStore })
  }
}
