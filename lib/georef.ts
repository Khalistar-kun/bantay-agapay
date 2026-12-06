/**
 * Campus map georeferencing (beta feedback #4 and #8).
 *
 * The campus map is an illustrated image (MAP_WIDTH x MAP_HEIGHT pixels), not a GPS map.
 * To place a visitor's live GPS position on it, an administrator records at least three
 * control points: a spot on the map image plus the real latitude/longitude of that spot.
 * A least-squares affine transform then maps GPS → map pixels. The same transform gives
 * the direction of true north on the image (needed for north-up and heading-up rotation)
 * and the scale in metres per pixel (needed for accuracy circles and distances).
 *
 * Pure functions only: this module runs in the browser and in tests.
 */
import { MAP_HEIGHT, MAP_WIDTH, type MapPoint } from './wayfinding'

export const GEOREF_KEY = 'campus_map_georef_v1'
export type ControlPoint = { x: number; y: number; lat: number; lon: number; label?: string }
export type Georef = {
  version: 1
  points: ControlPoint[]
  updatedAt: string
}
export type MapTransform = {
  originLat: number; originLon: number
  /** pixel = [a b c; d e f] · [east_m, north_m, 1] */
  a: number; b: number; c: number; d: number; e: number; f: number
  metersPerPixel: number
  /** Clockwise angle (degrees) from "up" on the map image to true north. */
  northAngleDeg: number
  /** Root-mean-square fit error of the control points, in metres. */
  rmsErrorM: number
}

const R = 6371000
const rad = Math.PI / 180

function toLocal(lat: number, lon: number, originLat: number, originLon: number) {
  return {
    east: (lon - originLon) * rad * R * Math.cos(originLat * rad),
    north: (lat - originLat) * rad * R,
  }
}

export function validControlPoint(value: unknown): ControlPoint | null {
  if (!value || typeof value !== 'object') return null
  const p = value as Record<string, unknown>
  const { x, y, lat, lon } = p
  if (typeof x !== 'number' || typeof y !== 'number' || typeof lat !== 'number' || typeof lon !== 'number') return null
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > MAP_WIDTH || y < 0 || y > MAP_HEIGHT) return null
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  const label = typeof p.label === 'string' ? p.label.trim().slice(0, 80) : undefined
  return { x: Math.round(x), y: Math.round(y), lat, lon, ...(label ? { label } : {}) }
}

/** Solve a 3x3 linear system with Cramer's rule (sufficient for normal equations here). */
function solve3(m: number[][], v: number[]): number[] | null {
  const det = (k: number[][]) =>
    k[0][0] * (k[1][1] * k[2][2] - k[1][2] * k[2][1]) -
    k[0][1] * (k[1][0] * k[2][2] - k[1][2] * k[2][0]) +
    k[0][2] * (k[1][0] * k[2][1] - k[1][1] * k[2][0])
  const D = det(m)
  if (!Number.isFinite(D) || Math.abs(D) < 1e-9) return null
  return [0, 1, 2].map(col => det(m.map((row, i) => row.map((val, j) => (j === col ? v[i] : val)))) / D)
}

/**
 * Least-squares affine fit from GPS to map pixels. Returns null when there are fewer than
 * three points, the points are (nearly) on one line, or the result is degenerate.
 */
export function fitTransform(points: ControlPoint[]): MapTransform | null {
  if (points.length < 3) return null
  const originLat = points.reduce((s, p) => s + p.lat, 0) / points.length
  const originLon = points.reduce((s, p) => s + p.lon, 0) / points.length
  const local = points.map(p => ({ ...toLocal(p.lat, p.lon, originLat, originLon), x: p.x, y: p.y }))
  // The control points must span an area, not a line (at least ~10 m in both extents).
  const areaCheck = Math.abs(
    local.reduce((s, p, i) => {
      const q = local[(i + 1) % local.length]
      return s + p.east * q.north - q.east * p.north
    }, 0)) / 2
  if (areaCheck < 50) return null
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]
  const vx = [0, 0, 0], vy = [0, 0, 0]
  for (const p of local) {
    const row = [p.east, p.north, 1]
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j]
      vx[i] += row[i] * p.x
      vy[i] += row[i] * p.y
    }
  }
  const sx = solve3(M, vx), sy = solve3(M, vy)
  if (!sx || !sy) return null
  const [a, b, c] = sx, [d, e, f] = sy
  const det = a * e - b * d
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null
  // Pixels per metre along east and north; average for an isotropic scale estimate.
  const pxPerM = (Math.hypot(a, d) + Math.hypot(b, e)) / 2
  if (!(pxPerM > 0)) return null
  const metersPerPixel = 1 / pxPerM
  // North in pixels is (b, e). Image "up" is (0, -1). Clockwise angle from up to north:
  const northAngleDeg = ((Math.atan2(b, -e) / rad) + 360) % 360
  const t: MapTransform = { originLat, originLon, a, b, c, d, e, f, metersPerPixel, northAngleDeg, rmsErrorM: 0 }
  const sq = local.reduce((s, p) => {
    const q = projectLocal(t, p.east, p.north)
    return s + ((q.x - p.x) ** 2 + (q.y - p.y) ** 2)
  }, 0)
  t.rmsErrorM = Math.sqrt(sq / local.length) * metersPerPixel
  return t
}

function projectLocal(t: MapTransform, east: number, north: number): MapPoint {
  return { x: t.a * east + t.b * north + t.c, y: t.d * east + t.e * north + t.f }
}

/** GPS → map pixel (may fall outside the image when the visitor is off campus). */
export function project(t: MapTransform, lat: number, lon: number): MapPoint {
  const { east, north } = toLocal(lat, lon, t.originLat, t.originLon)
  return projectLocal(t, east, north)
}

export function onMap(p: MapPoint, marginPx = 0): boolean {
  return p.x >= -marginPx && p.y >= -marginPx && p.x <= MAP_WIDTH + marginPx && p.y <= MAP_HEIGHT + marginPx
}

export function readGeoref(raw: string | null | undefined): Georef | null {
  if (!raw || raw.length > 8000) return null
  try {
    const item = JSON.parse(raw) as Record<string, unknown>
    if (!item || item.version !== 1 || !Array.isArray(item.points) || item.points.length > 20) return null
    const points = item.points.map(validControlPoint)
    if (points.some(p => !p)) return null
    return { version: 1, points: points as ControlPoint[], updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : '' }
  } catch { return null }
}

/** Largest accepted calibration error. Beyond this, live positions would mislead visitors. */
export const MAX_CALIBRATION_RMS_M = 15

/** Smallest signed difference between two angles, in degrees (-180, 180]. */
export function angleDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}
/** Exponential smoothing for compass angles that handles the 359°→0° wrap. */
export function smoothAngle(previous: number | null, next: number, factor = 0.25): number {
  if (previous === null || !Number.isFinite(previous)) return (next + 360) % 360
  return (previous + angleDelta(previous, next) * factor + 360) % 360
}
/**
 * Map rotation (CSS degrees, clockwise) for a viewing mode.
 * fixed: as printed. north: true north up. heading: the visitor's direction of travel up.
 */
export function mapRotation(mode: 'fixed' | 'north' | 'heading', t: MapTransform | null, headingDeg: number | null): number {
  if (!t || mode === 'fixed') return 0
  if (mode === 'north' || headingDeg === null) return -t.northAngleDeg
  return -(t.northAngleDeg + headingDeg)
}
/** Straight-line distance in metres between two map pixels. */
export function pixelDistanceM(t: MapTransform, a: MapPoint, b: MapPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y) * t.metersPerPixel
}
/** Compass bearing (degrees from true north) from map point a to b. */
export function bearingOnMap(t: MapTransform, a: MapPoint, b: MapPoint): number {
  const screenAngle = Math.atan2(b.x - a.x, -(b.y - a.y)) / rad // clockwise from image-up
  return (screenAngle - t.northAngleDeg + 720) % 360
}
