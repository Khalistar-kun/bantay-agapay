"use client"
/**
 * Visitor's own live position and travel direction (beta #8 and #4).
 *
 * Privacy: readings stay in this browser tab. Nothing here sends, logs or stores a
 * location; stop() and unmount discard the last fix. Permission is requested only when
 * the visitor presses the button (start), never on page load.
 *
 * Direction rules (beta #4): the heading only changes while the visitor is actually
 * walking and the source is trustworthy. While standing still, or when the compass is
 * uncalibrated/absent, the last heading is frozen instead of letting the map spin.
 */
import { useCallback, useEffect, useRef, useState } from "react"
import { angleDelta, smoothAngle } from "@/lib/georef"

export type LiveFix = { lat: number; lon: number; accuracy: number; at: number }
export type LiveStatus = "off" | "starting" | "live" | "denied" | "unavailable" | "error"
export type HeadingState = {
  value: number | null          // degrees clockwise from true north, smoothed
  source: "compass" | "gps" | null
  moving: boolean
  reliable: boolean             // false → value is frozen (or null)
  note: string
}

const WALKING_MPS = 0.7         // ~2.5 km/h
const STILL_MPS = 0.4
const DEADBAND_DEG = 5          // ignore tiny wobbles
const MAX_COMPASS_ERROR_DEG = 25

type OrientationEventIOS = DeviceOrientationEvent & { webkitCompassHeading?: number; webkitCompassAccuracy?: number }
type PermissionCapable = { requestPermission?: () => Promise<"granted" | "denied"> }

function haversine(a: LiveFix, b: { lat: number; lon: number }) {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)))
}
function screenAngle() {
  if (typeof window === "undefined") return 0
  const so = window.screen?.orientation?.angle
  return typeof so === "number" ? so : 0
}

export function useLivePosition() {
  const [status, setStatus] = useState<LiveStatus>("off")
  const [fix, setFix] = useState<LiveFix | null>(null)
  const [message, setMessage] = useState("")
  const [heading, setHeading] = useState<HeadingState>({ value: null, source: null, moving: false, reliable: false, note: "" })
  const watchId = useRef<number | null>(null)
  const lastFix = useRef<LiveFix | null>(null)
  const speed = useRef(0)
  const compass = useRef<{ deg: number; at: number } | null>(null)
  const gpsCourse = useRef<number | null>(null)
  const smoothed = useRef<number | null>(null)
  const lastEmit = useRef(0)
  const detach = useRef<() => void>(() => {})

  const recompute = useCallback((force = false) => {
    const now = Date.now()
    if (!force && now - lastEmit.current < 150) return
    lastEmit.current = now
    const moving = speed.current >= WALKING_MPS || (smoothed.current !== null && speed.current > STILL_MPS)
    const compassFresh = compass.current && now - compass.current.at < 2000 ? compass.current.deg : null
    const target = compassFresh ?? gpsCourse.current
    const source: HeadingState["source"] = compassFresh !== null ? "compass" : gpsCourse.current !== null ? "gps" : null
    if (moving && target !== null) {
      const prev = smoothed.current
      if (prev === null || Math.abs(angleDelta(prev, target)) >= DEADBAND_DEG) smoothed.current = smoothAngle(prev, target, 0.3)
      setHeading({ value: smoothed.current, source, moving, reliable: true, note: "" })
    } else {
      setHeading({
        value: smoothed.current, source, moving, reliable: false,
        note: target === null
          ? "Direction unavailable on this phone — showing north-up. Start walking to use GPS direction."
          : "Paused while you are standing still.",
      })
    }
  }, [])

  const stop = useCallback(() => {
    if (watchId.current !== null && typeof navigator !== "undefined") navigator.geolocation?.clearWatch(watchId.current)
    watchId.current = null
    detach.current(); detach.current = () => {}
    lastFix.current = null; compass.current = null; gpsCourse.current = null; smoothed.current = null; speed.current = 0
    setFix(null)
    setHeading({ value: null, source: null, moving: false, reliable: false, note: "" })
    setStatus("off"); setMessage("")
  }, [])

  const attachCompass = useCallback(async () => {
    if (typeof window === "undefined" || typeof DeviceOrientationEvent === "undefined") return
    // iOS 13+: permission must be requested inside the button's click handler.
    const ctor = DeviceOrientationEvent as unknown as PermissionCapable
    if (typeof ctor.requestPermission === "function") {
      try { if ((await ctor.requestPermission()) !== "granted") return } catch { return }
    }
    const onIOS = (e: Event) => {
      const ev = e as OrientationEventIOS
      if (typeof ev.webkitCompassHeading !== "number") return
      const acc = ev.webkitCompassAccuracy
      if (typeof acc !== "number" || acc < 0 || acc > MAX_COMPASS_ERROR_DEG) { compass.current = null; return }
      compass.current = { deg: (ev.webkitCompassHeading + screenAngle()) % 360, at: Date.now() }
      recompute()
    }
    const onAbsolute = (e: Event) => {
      const ev = e as DeviceOrientationEvent
      if (!ev.absolute || typeof ev.alpha !== "number") { return }
      compass.current = { deg: (360 - ev.alpha + screenAngle()) % 360, at: Date.now() }
      recompute()
    }
    window.addEventListener("deviceorientation", onIOS)
    window.addEventListener("deviceorientationabsolute", onAbsolute)
    detach.current = () => {
      window.removeEventListener("deviceorientation", onIOS)
      window.removeEventListener("deviceorientationabsolute", onAbsolute)
    }
  }, [recompute])

  const start = useCallback(async () => {
    if (watchId.current !== null) return
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setStatus("unavailable"); setMessage("This device or browser cannot provide location."); return
    }
    setStatus("starting"); setMessage("Waiting for your phone's location…")
    await attachCompass()
    watchId.current = navigator.geolocation.watchPosition(pos => {
      const { latitude, longitude, accuracy, speed: gpsSpeed, heading: gpsHeading } = pos.coords
      const next: LiveFix = { lat: latitude, lon: longitude, accuracy, at: pos.timestamp || Date.now() }
      const prev = lastFix.current
      if (typeof gpsSpeed === "number" && Number.isFinite(gpsSpeed)) speed.current = gpsSpeed
      else if (prev && accuracy <= 30) {
        const dt = (next.at - prev.at) / 1000
        speed.current = dt > 0.5 ? haversine(prev, next) / dt : speed.current
      }
      gpsCourse.current = typeof gpsHeading === "number" && Number.isFinite(gpsHeading) && speed.current >= WALKING_MPS && accuracy <= 30
        ? gpsHeading : gpsCourse.current
      lastFix.current = next
      setFix(next); setStatus("live"); setMessage("")
      recompute(true)
    }, err => {
      if (err.code === 1) { stop(); setStatus("denied"); setMessage("Location permission was not given. The map still works without it.") }
      else { setStatus("error"); setMessage(err.code === 3 ? "Still looking for a GPS signal… Move to an open area." : "Location is temporarily unavailable.") }
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 })
  }, [attachCompass, recompute, stop])

  useEffect(() => () => {
    if (watchId.current !== null) navigator.geolocation?.clearWatch(watchId.current)
    detach.current()
  }, [])

  return { status, fix, message, heading, start, stop }
}
