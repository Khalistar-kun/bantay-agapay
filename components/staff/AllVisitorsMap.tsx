"use client"
/**
 * Campus-wide map of every checked-in visitor who is currently sharing their location.
 * Staff-only data from /api/security/inside (ADMIN or SECURITY). Positions follow the same
 * privacy rules as the roster: only visitors who opted in, hidden after 30 minutes without
 * an update, and cleared when they stop sharing or check out.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import Link from "next/link"

type Visitor = {
  id: string; reference_number: string; full_name: string; destination_name: string
  current_latitude: number | null; current_longitude: number | null
  location_accuracy_m: number | null; location_updated_at: string | null
  location_status: "SHARING_ACTIVE" | "DELAYED" | "LAST_KNOWN" | "STALE" | "NOT_SHARED" | "LOW_ACCURACY" | "WAITING_FOR_GPS"
}
type Leaflet = any // eslint-disable-line @typescript-eslint/no-explicit-any
declare global { interface Window { L: any } } // eslint-disable-line @typescript-eslint/no-explicit-any

const STYLE: Record<string, { color: string; label: string }> = {
  SHARING_ACTIVE: { color: "#047857", label: "Live" },
  DELAYED: { color: "#d97706", label: "Delayed" },
  LAST_KNOWN: { color: "#6b7280", label: "Last known (not updating)" },
}
const shown = (v: Visitor) => v.location_status in STYLE && v.current_latitude !== null && v.current_longitude !== null

let leafletPromise: Promise<Leaflet> | null = null
function loadLeaflet(): Promise<Leaflet> {
  if (typeof window === "undefined") return Promise.reject(new Error("No browser"))
  if (window.L) return Promise.resolve(window.L)
  if (!leafletPromise) {
    leafletPromise = new Promise((resolve, reject) => {
      if (!document.querySelector('link[href*="leaflet@1.9.4/dist/leaflet.css"]')) {
        const link = document.createElement("link")
        link.rel = "stylesheet"; link.href = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.css"
        document.head.appendChild(link)
      }
      const existing = document.querySelector<HTMLScriptElement>('script[src*="leaflet@1.9.4/dist/leaflet.js"]')
      const script = existing || document.createElement("script")
      script.addEventListener("load", () => window.L ? resolve(window.L) : reject(new Error("Map library failed")))
      script.addEventListener("error", () => { leafletPromise = null; reject(new Error("Map library could not load")) })
      if (!existing) { script.src = "https://cdn.jsdelivr.net/npm/leaflet@1.9.4/dist/leaflet.js"; script.async = true; document.head.appendChild(script) }
    })
  }
  return leafletPromise
}
function ago(iso: string | null) {
  if (!iso) return ""
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000))
  return s < 90 ? s + "s ago" : Math.round(s / 60) + " min ago"
}
/** Built with DOM text nodes (never HTML strings) so visitor-entered names cannot inject markup. */
function label(v: Visitor) {
  const box = document.createElement("div")
  const name = document.createElement("strong"); name.textContent = v.full_name
  const line = document.createElement("div")
  line.textContent = v.reference_number + " · " + v.destination_name
  const status = document.createElement("div")
  status.textContent = STYLE[v.location_status].label + " · " + ago(v.location_updated_at) +
    (v.location_accuracy_m !== null ? " · ±" + Math.round(v.location_accuracy_m) + " m" : "")
  status.style.color = STYLE[v.location_status].color
  box.append(name, line, status)
  return box
}

export function AllVisitorsMap({ rosterHref = "/security/inside" }: { rosterHref?: string }) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<Leaflet>(null)
  const layers = useRef(new Map<string, { dot: Leaflet; ring: Leaflet }>())
  const fitted = useRef(false)
  const [visitors, setVisitors] = useState<Visitor[]>([])
  const [error, setError] = useState("")
  const [mapError, setMapError] = useState("")
  const [updated, setUpdated] = useState<string | null>(null)
  const [ready, setReady] = useState(false)

  const refresh = useCallback(async () => {
    try {
      const res = await fetch("/api/security/inside", { cache: "no-store" })
      const data = await res.json()
      if (!res.ok) throw Error(data.error || "Visitor locations unavailable")
      setVisitors(data.visitors || []); setUpdated(data.checkedAt || new Date().toISOString()); setError("")
    } catch (e) { setError(e instanceof Error ? e.message : "Visitor locations unavailable") }
  }, [])

  // Map setup, centred on the school's configured location.
  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const L = await loadLeaflet()
        if (cancelled || !container.current || map.current) return
        let center: [number, number] = [14.737, 120.9728], radius = 500
        try {
          const r = await fetch("/api/client-demo?action=geofence", { cache: "no-store" })
          const b = (await r.json())?.boundary
          if (r.ok && b && Number.isFinite(b.latitude) && Number.isFinite(b.longitude)) { center = [b.latitude, b.longitude]; radius = Number(b.radius) || radius }
        } catch { /* default campus centre */ }
        if (cancelled || !container.current) return
        const m = L.map(container.current, { scrollWheelZoom: false }).setView(center, 17)
        L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { attribution: "© OpenStreetMap contributors", maxZoom: 19 }).addTo(m)
        L.circle(center, { radius, color: "#82172a", weight: 2, fill: false, dashArray: "8 8", interactive: false }).addTo(m)
        map.current = m
        setReady(true)
        requestAnimationFrame(() => m.invalidateSize())
      } catch (e) { if (!cancelled) setMapError(e instanceof Error ? e.message : "Map unavailable") }
    })()
    return () => {
      cancelled = true
      map.current?.remove(); map.current = null; layers.current.clear(); fitted.current = false
    }
  }, [])

  // Roster polling: every 10 s while the tab is visible and online.
  useEffect(() => {
    void refresh()
    const t = setInterval(() => { if (!document.hidden && navigator.onLine) void refresh() }, 10000)
    const onVisible = () => { if (!document.hidden) void refresh() }
    document.addEventListener("visibilitychange", onVisible)
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible) }
  }, [refresh])

  // Sync markers in place (no map rebuild, so staff can pan/zoom undisturbed).
  useEffect(() => {
    const L = typeof window !== "undefined" ? window.L : null
    const m = map.current
    if (!ready || !L || !m) return
    const keep = new Set<string>()
    for (const v of visitors.filter(shown)) {
      keep.add(v.id)
      const pos: [number, number] = [v.current_latitude as number, v.current_longitude as number]
      const { color } = STYLE[v.location_status]
      const dashed = v.location_status === "LAST_KNOWN" ? "6 6" : undefined
      const radius = Math.max(5, v.location_accuracy_m || 25)
      let layer = layers.current.get(v.id)
      if (!layer) {
        const ring = L.circle(pos, { radius, color, weight: 1, fillOpacity: 0.1, dashArray: dashed, interactive: false }).addTo(m)
        ring.bringToBack()
        const dot = L.circleMarker(pos, { radius: 9, color: "#fff", weight: 3, fillColor: color, fillOpacity: 1 }).addTo(m)
        layer = { dot, ring }; layers.current.set(v.id, layer)
      }
      layer.dot.setLatLng(pos).setStyle({ fillColor: color })
      layer.ring.setLatLng(pos).setRadius(radius).setStyle({ color, dashArray: dashed })
      layer.dot.unbindTooltip().bindTooltip(label(v), { direction: "top", offset: [0, -8] })
    }
    for (const [id, layer] of layers.current) {
      if (!keep.has(id)) { layer.dot.remove(); layer.ring.remove(); layers.current.delete(id) }
    }
    if (!fitted.current && keep.size) {
      const pts = [...layers.current.values()].map(l => l.dot.getLatLng())
      m.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 18 })
      fitted.current = true
    }
  }, [visitors, ready])

  function fitAll() {
    const L = window.L, m = map.current
    const pts = [...layers.current.values()].map(l => l.dot.getLatLng())
    if (L && m && pts.length) m.fitBounds(L.latLngBounds(pts).pad(0.3), { maxZoom: 18 })
  }

  const onMap = visitors.filter(shown)
  const live = onMap.filter(v => v.location_status === "SHARING_ACTIVE").length
  const notShown = visitors.filter(v => !shown(v))

  return (
    <section aria-label="All visitors map" className="min-w-0 rounded-2xl border border-rose-100 bg-white p-4 shadow-sm sm:p-6 space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-bold">Visitor Locations · All Visitors</h2>
          <p className="text-xs text-gray-600">
            {visitors.length} on campus · {onMap.length} on map ({live} live) · {notShown.length} not sharing or no recent position
            {updated ? " · updated " + new Date(updated).toLocaleTimeString("en-PH", { timeZone: "Asia/Manila" }) : ""}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={fitAll} disabled={!onMap.length} className="rounded-lg border border-[#82172a] px-3 py-2 text-sm font-semibold text-[#82172a] disabled:opacity-40">Show All</button>
          <Link href={rosterHref} className="rounded-lg bg-[#82172a] px-3 py-2 text-sm font-semibold text-white">Visitor List</Link>
        </div>
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-900">{error}</p>}
      {mapError ? <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{mapError}. Use the visitor list instead.</p>
        : <div ref={container} className="h-80 w-full rounded-xl border sm:h-[28rem]" />}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-gray-700">
        {Object.entries(STYLE).map(([k, s]) => <span key={k}><span style={{ color: s.color }}>●</span> {s.label}</span>)}
        <span><span className="text-[#82172a]">◌</span> School area</span>
      </div>
      {notShown.length > 0 && <details className="text-xs text-gray-600">
        <summary className="cursor-pointer font-semibold">Not on the map ({notShown.length})</summary>
        <ul className="mt-2 space-y-1">{notShown.map(v => <li key={v.id}>{v.full_name} · {v.reference_number} · {v.destination_name}</li>)}</ul>
      </details>}
      <p className="text-xs text-gray-500">Visitors are required to share while inside; anyone not shown is not sharing or has no recent position. Phone GPS is approximate (often ±5–30 m) and is not proof of a visitor&apos;s exact location.</p>
    </section>
  )
}
