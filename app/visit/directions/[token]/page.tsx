"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { MAP_WIDTH, MAP_HEIGHT, type MapPoint } from "@/lib/wayfinding"
import { type Georef, angleDelta, bearingOnMap, fitTransform, mapRotation, onMap, pixelDistanceM, project } from "@/lib/georef"
import { useLivePosition } from "@/components/visitor/useLivePosition"

type ViewMode = "fixed" | "north" | "heading"
const COMPASS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"]
const compassWord = (deg: number) => COMPASS[Math.round(((deg % 360) + 360) % 360 / 45) % 8]
/** Above this, a dot on a campus map would mislead more than help. */
const HIDE_ABOVE_M = 60
const APPROX_ABOVE_M = 20

type Destination = {
  name: string; building: string | null; floor: string | null; room: string | null
  description?: string | null
  landmark: string | null; directions: string | null; map_x: number | null; map_y: number | null
}
type VisitRoute = {
  status: string; destination: Destination; available: boolean
  points?: MapPoint[] | null; instructions?: string | null; message?: string | null
  georef?: Georef | null
}
const noRoute = "A verified walking route is not available yet. Ask the school guard for directions."

export default function VisitorWayfindingPage() {
  const params = useParams()
  const token = typeof params.token === "string" ? params.token : ""
  const [route, setRoute] = useState<VisitRoute | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState("")
  const [zoom, setZoom] = useState(false)
  const [gpsBusy,setGpsBusy] = useState(false)
  const [gpsMessage,setGpsMessage] = useState("")
  const [gpsAccuracy,setGpsAccuracy] = useState<number|null>(null)
  const live = useLivePosition()
  const [view, setView] = useState<ViewMode>("fixed")
  const shownRotation = useRef(0)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { if (live.status !== "live") return; const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [live.status])
  const transform = useMemo(() => route?.georef?.points ? fitTransform(route.georef.points) : null, [route])
  // Optional vicinity check, not an attempt to locate the visitor on a floor plan.
  async function checkSchoolVicinity(){
    setGpsBusy(true);setGpsMessage("");setGpsAccuracy(null)
    try{
      if(!navigator.geolocation)throw Error("This device cannot provide a GPS reading.")
      const response=await fetch("/api/client-demo?action=geofence",{cache:"no-store"})
      const result=await response.json()
      if(!response.ok||!result.boundary)throw Error("School geofence settings are unavailable.")
      const b=result.boundary as {latitude:number;longitude:number;radius:number}
      const location=await new Promise<GeolocationPosition>((resolve,reject)=>
        navigator.geolocation.getCurrentPosition(resolve,reject,{
          enableHighAccuracy:true,maximumAge:0,timeout:13000
        })
      )
      const {latitude,longitude,accuracy}=location.coords
      if(!Number.isFinite(accuracy)||accuracy>150)throw Error(
        "GPS accuracy is low. Try outside a building near an open area."
      )
      const rad=Math.PI/180
      const da=(b.latitude-latitude)*rad
      const db=(b.longitude-longitude)*rad
      const inner=Math.sin(da/2)**2+
        Math.cos(latitude*rad)*Math.cos(b.latitude*rad)*Math.sin(db/2)**2
      const distance=6371000*2*Math.atan2(Math.sqrt(inner),Math.sqrt(Math.max(0,1-inner)))
      setGpsAccuracy(Math.round(accuracy))
      setGpsMessage(distance<=b.radius?
        "Your phone reports a location near the school. Follow the approved route on the map, and observe campus signs.":
        "Your phone reports that you may be outside the school's configured radius. Ask a guard for your permitted entrance.")
    }catch(e){setGpsMessage(e instanceof Error?e.message:"Unable to determine GPS location")}
    finally{setGpsBusy(false)}
  }

  useEffect(() => {
    if (!token) return
    let active = true
    fetch("/api/visit/wayfinding?token=" + encodeURIComponent(token), { cache: "no-store" })
      .then(async response => {
        const data = await response.json()
        if (!response.ok) throw Error(data.error || "Walking directions could not be loaded.")
        return data as VisitRoute
      })
      .then(result => { if (active) setRoute(result) })
      .catch(err => { if (active) setError(err instanceof Error ? err.message : "Directions unavailable") })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token])

  if (loading) return <div className="min-h-screen flex items-center justify-center bg-[#faf6f7]">
    <p role="status" className="rounded-xl bg-white p-6 text-gray-700">Loading campus directions…</p>
  </div>
  if (error || !route) return <main className="min-h-screen w-full min-w-0 flex items-center justify-center bg-[#faf6f7] p-4">
    <div className="rounded-2xl bg-white p-8 shadow-sm max-w-md w-full">
      <h1 className="text-2xl font-bold text-[#82172a]">Directions unavailable</h1>
      <p role="alert" className="mt-3">{error || "Your visitor pass could not be found."}</p>
      <Link className="mt-5 inline-block underline text-[#82172a]" href="/">Return home</Link>
    </div>
  </main>

  const d = route.destination
  const points = route.available && Array.isArray(route.points) && route.points.length >= 3 ? route.points : null
  const steps = route.instructions?.split(/\r?\n/).map(s => s.trim()).filter(Boolean) || []
  const destinationHasPin = d.map_x !== null && d.map_y !== null
  const location = [d.building, d.floor, d.room].filter(Boolean).join(" · ")
  const destPoint: MapPoint | null = destinationHasPin ? { x: Number(d.map_x), y: Number(d.map_y) } : null
  const liveEnabled = route.status === "INSIDE" && transform !== null
  const fix = liveEnabled ? live.fix : null
  const me = fix && transform ? project(transform, fix.lat, fix.lon) : null
  const meOnMap = me ? onMap(me, 40) : false
  const showDot = Boolean(me && meOnMap && fix && fix.accuracy <= HIDE_ABOVE_M)
  const accuracyPx = fix && transform ? Math.min(600, fix.accuracy / transform.metersPerPixel) : 0
  const stale = fix ? now - fix.at > 30000 : false
  const distance = showDot && me && destPoint && transform ? pixelDistanceM(transform, me, destPoint) : null
  const bearing = showDot && me && destPoint && transform ? bearingOnMap(transform, me, destPoint) : null
  const headingForMap = live.heading.value
  const rotation = liveEnabled ? mapRotation(view, transform, view === "heading" ? headingForMap : null) : 0
  // Unwrap so 359° → 1° animates 2°, not a full spin.
  shownRotation.current += angleDelta(shownRotation.current, rotation)
  const pivot = showDot && me ? me : { x: MAP_WIDTH / 2, y: MAP_HEIGHT / 2 }
  const liveText = !fix ? ""
    : !meOnMap ? "You appear to be outside the mapped campus area. Use the main gate and ask the guard if unsure."
    : fix.accuracy > HIDE_ABOVE_M ? "Your phone's location is too imprecise right now (±" + Math.round(fix.accuracy) + " m) to show on the map. Move to an open area away from buildings."
    : (fix.accuracy > APPROX_ABOVE_M ? "Approximate position (±" + Math.round(fix.accuracy) + " m) — the blue circle shows where you may be. " : "Position accurate to about ±" + Math.round(fix.accuracy) + " m. ")
      + (distance !== null && bearing !== null ? (distance < 15 ? "You are at or very near your destination." : "About " + (Math.round(distance / 5) * 5) + " m to your destination, toward the " + compassWord(bearing) + " (straight-line; follow the marked path).") : "")
  const statusText = route.status === "PENDING" ? "Waiting for security approval"
    : route.status === "EXITED" ? "Visitor checked out"
    : route.status === "DENIED" ? "Entry not approved"
    : "Campus directions"

  return (
    <main className="min-h-screen w-full min-w-0 bg-[#faf6f7] text-[#30222a] px-3 py-5 sm:p-8 overflow-x-clip">
      <div className="mx-auto w-full min-w-0 max-w-5xl space-y-4 sm:space-y-5">
        <header className="min-w-0 rounded-2xl p-5 sm:p-8 text-white bg-gradient-to-br from-[#a22037] via-[#82172a] to-[#471320]">
          <p className="uppercase tracking-widest text-xs font-semibold text-[#f6d2cf]">Bantay-Agapay · Campus Wayfinding</p>
          <h1 className="text-[1.65rem] leading-tight sm:text-4xl font-extrabold mt-3 break-words">Find your destination</h1>
          <p className="mt-2 text-[#fce8eb]">{statusText}</p>
        </header>
        <section className="min-w-0 rounded-2xl bg-white border border-rose-100 p-4 sm:p-7 shadow-sm space-y-3">
          <h2 className="text-xl sm:text-2xl font-bold text-[#541322] break-words">{d.name}</h2>
          {location && <p className="font-medium text-gray-700">{location}</p>}
          {d.description && <p className="text-sm text-gray-700 whitespace-pre-line">{d.description}</p>}
          {d.landmark && <p className="text-sm text-gray-600">Landmark: {d.landmark}</p>}
          {!points && <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
            <strong>{route.status !== "INSIDE" ? "Entry not yet authorized" : "Route not published"}</strong>
            <p className="text-sm mt-1">{route.message || noRoute}</p>
          </div>}
        </section>
        {liveEnabled&&<section aria-label="Live position" className="min-w-0 rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-6 space-y-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-bold text-lg">Show where I am on the map</h2>
              <p className="mt-1 text-xs text-gray-600">Optional. Your location is used only on this phone to draw your position. It is not sent to the school or saved, and it stops when you press Stop or leave this page.</p>
            </div>
            {live.status==="off"||live.status==="denied"||live.status==="unavailable"
              ? <button type="button" onClick={()=>void live.start()} className="w-full shrink-0 rounded-xl bg-[#1d4ed8] px-5 py-3 text-sm font-semibold text-white sm:w-auto">📍 Show My Position</button>
              : <button type="button" onClick={live.stop} className="w-full shrink-0 rounded-xl border border-[#1d4ed8] px-5 py-3 text-sm font-semibold text-[#1d4ed8] sm:w-auto">Stop & Clear My Location</button>}
          </div>
          {(live.message||liveText)&&<div role="status" aria-live="polite" className="rounded-xl bg-blue-50 p-3 text-sm text-blue-950">
            {live.message||liveText}{stale?" (Last update over 30 seconds ago — signal may be weak.)":""}
          </div>}
          {live.status!=="off"&&<fieldset className="flex flex-wrap items-center gap-2 text-sm">
            <legend className="sr-only">Map orientation</legend>
            <span className="font-semibold text-gray-700">Map orientation:</span>
            {([["fixed","As printed"],["north","North up"],["heading","Direction I'm walking"]] as [ViewMode,string][]).map(([v,label])=>
              <button key={v} type="button" aria-pressed={view===v} onClick={()=>setView(v)}
                className={"rounded-lg px-3 py-1.5 font-semibold "+(view===v?"bg-[#1d4ed8] text-white":"bg-gray-100 text-gray-800")}>{label}</button>)}
            {view==="heading"&&live.heading.note&&<span className="w-full text-xs text-gray-600">{live.heading.note}</span>}
          </fieldset>}
        </section>}
        {route.status==="INSIDE"&&!liveEnabled&&<section className="min-w-0 rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="font-bold text-lg">Phone GPS Check</h2>
              <p className="mt-1 text-xs text-gray-600">Check whether your phone is near campus. Live position on the map is not available until the school calibrates this map. Location sharing with school security is required while you are inside: turn it on from your <a className="font-bold underline" href={"/pass/"+token}>QR pass</a>.</p>
            </div>
            <button type="button" disabled={gpsBusy} onClick={()=>void checkSchoolVicinity()}
              className="w-full shrink-0 rounded-xl bg-[#82172a] px-5 py-3 text-sm font-semibold text-white disabled:opacity-50 sm:w-auto">
              {gpsBusy?"Checking GPS…":"📍 Enable GPS Check"}
            </button>
          </div>
          {gpsMessage&&<div role="status" className="mt-3 rounded-xl bg-[#f6edf1] p-3 text-sm text-[#542333]">
            {gpsMessage}{gpsAccuracy!==null?" Approximate accuracy: ±"+gpsAccuracy+" meters.":""}
          </div>}
        </section>}
        <section className="min-w-0 max-w-full rounded-2xl bg-white border border-rose-100 p-3 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 min-w-0">
            <div>
              <h2 className="font-bold text-lg">Illustrated campus map</h2>
              <p className="text-xs text-gray-500">{liveEnabled ? "Follow the marked walkway. Your live position is approximate; GPS is less accurate near or inside buildings." : "Static walkway guidance, not GPS turn-by-turn navigation."}</p>
            </div>
            <button type="button" onClick={() => setZoom(!zoom)}
              className="w-full sm:w-auto rounded-xl border border-[#82172a] px-4 py-3 sm:py-2 text-sm font-semibold text-[#82172a]">
              {zoom ? "Fit Map" : "Zoom for Details"}
            </button>
          </div>
          <div className="w-full max-w-full min-w-0 overflow-x-auto overflow-y-auto overscroll-x-contain max-h-[70vh] sm:max-h-[80vh] rounded-xl border border-rose-100 bg-[#f9f5ef]">
            <div className={"relative transition-transform duration-300 ease-out " + (zoom ? "w-[820px] min-w-[820px]" : "w-full min-w-0")}
              style={rotation || shownRotation.current ? { transform: "rotate(" + shownRotation.current + "deg)", transformOrigin: (pivot.x / MAP_WIDTH * 100) + "% " + (pivot.y / MAP_HEIGHT * 100) + "%" } : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/campus-map.png" alt="Illustrated AFGBMTS campus map with approved walking path if available"
                className="block w-full h-auto max-w-none" />
              <svg viewBox={"0 0 " + MAP_WIDTH + " " + MAP_HEIGHT} preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full pointer-events-none" role="img"
                aria-label={points ? "Approved walking path from the main gate to the destination" : "Destination location on campus map"}>
                <defs>
                  <marker id="wayfinding-arrow" markerWidth="8" markerHeight="8" refX="6" refY="3" orient="auto" markerUnits="strokeWidth">
                    <path d="M0 0 L6 3 L0 6" fill="none" stroke="#82172a" strokeWidth="1.6" />
                  </marker>
                </defs>
                {points && <>
                  <polyline points={points.map(p => p.x + "," + p.y).join(" ")} fill="none" stroke="white" strokeWidth="18" strokeLinejoin="round" strokeLinecap="round" />
                  <polyline points={points.map(p => p.x + "," + p.y).join(" ")} fill="none" stroke="#82172a" strokeWidth="8" strokeLinejoin="round" strokeLinecap="round" strokeDasharray="28 14" markerMid="url(#wayfinding-arrow)" markerEnd="url(#wayfinding-arrow)" />
                  <circle cx={points[0].x} cy={points[0].y} r="21" fill="#148359" stroke="white" strokeWidth="6"/>
                  <text x={points[0].x+24} y={points[0].y-22} stroke="white" strokeWidth="5" paintOrder="stroke" fontSize="26" fontWeight="bold" fill="#148359">START · MAIN GATE</text>
                  <circle cx={points[points.length-1].x} cy={points[points.length-1].y} r="22" fill="#82172a" stroke="white" strokeWidth="6"/>
                  <text x={points[points.length-1].x+24} y={points[points.length-1].y-23} stroke="white" strokeWidth="5" paintOrder="stroke" fontSize="26" fontWeight="bold" fill="#82172a">DESTINATION</text>
                </>}
                {showDot && me && <g aria-label="Your approximate position">
                  <circle cx={me.x} cy={me.y} r={Math.max(18, accuracyPx)} fill="#1d4ed8" fillOpacity="0.15" stroke="#1d4ed8" strokeOpacity="0.5" strokeWidth="3" />
                  {live.heading.value!==null&&transform&&<path d={"M " + me.x + " " + (me.y - 52) + " L " + (me.x - 16) + " " + (me.y - 20) + " L " + (me.x + 16) + " " + (me.y - 20) + " Z"} fill="#1d4ed8"
                    opacity={live.heading.reliable ? 0.9 : 0.35} transform={"rotate(" + (transform.northAngleDeg + live.heading.value) + " " + me.x + " " + me.y + ")"} />}
                  <circle cx={me.x} cy={me.y} r="15" fill="#1d4ed8" stroke="white" strokeWidth="6" opacity={stale ? 0.5 : 1} />
                  <text x={me.x + 22} y={me.y + 40} stroke="white" strokeWidth="5" paintOrder="stroke" fontSize="24" fontWeight="bold" fill="#1d4ed8">YOU</text>
                </g>}
                {!points && destinationHasPin &&
                  <circle cx={Number(d.map_x)} cy={Number(d.map_y)} r="20" fill="#82172a" stroke="white" strokeWidth="6" />}
              </svg>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm text-gray-700">
            {points && <span><span className="text-emerald-700">●</span> Main gate</span>}
            <span><span className="text-[#82172a]">●</span> Destination</span>
            {points && <span>⟶ Follow the marked maroon walkway</span>}
            {showDot && <span><span className="text-[#1d4ed8]">●</span> You (approximate)</span>}
          </div>
        </section>
        <section className="min-w-0 rounded-2xl border border-rose-100 bg-white p-4 sm:p-7 shadow-sm space-y-3 break-words">
          <h2 className="text-lg font-bold">Walking instructions</h2>
          {points ? <ol className="list-decimal pl-5 space-y-3 text-sm text-gray-700">
            <li>Enter through the main gate after the security guard approves your visit.</li>
            <li>Follow the highlighted maroon walking route and arrows on the campus map.</li>
            {steps.map((instruction, i) => <li key={i}>{instruction}</li>)}
            <li>Proceed to <strong>{d.name}</strong>{d.room ? ", room " + d.room : ""}.</li>
          </ol> : <p className="text-sm text-gray-600">Ask the guard for an approved path before walking to the destination.</p>}
          {route.status === "INSIDE" && d.directions && <p className="text-sm border-t pt-3 text-gray-700"><strong>Additional destination note:</strong> {d.directions}</p>}
          <p className="text-xs text-gray-500">Always follow posted campus safety signs and instructions from school staff. The map does not detect temporary closures.</p>
        </section>
        <div className="flex flex-col sm:flex-row gap-3 pb-4 min-w-0">
          <Link className="w-full sm:flex-1 sm:min-w-[200px] text-center rounded-xl bg-[#82172a] text-white font-semibold px-5 py-3"
            href={"/visit/status/" + encodeURIComponent(token)}>← Back to my QR pass</Link>
          <Link href="/" className="w-full sm:flex-1 sm:min-w-[200px] text-center rounded-xl bg-white border border-gray-200 text-gray-800 font-semibold px-5 py-3">Return home</Link>
        </div>
      </div>
    </main>
  )
}
