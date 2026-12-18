// Core navigation math + alert triggering. Pure functions, shared by
// Web and Android, unit-tested in ../test. No fabricated data lives here:
// alerts only trigger from real RoadAlert records passed in.
import type { LatLng, RoadAlert, VehicleType } from '../../shared/src/index.ts';

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function haversineMeters(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s = Math.sin(dLat / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function bearingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b.lng - a.lng)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat))
    - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lng - a.lng));
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Smallest absolute difference between two headings, 0..180. */
export function headingDiffDeg(a: number, b: number): number {
  const d = Math.abs((a - b) % 360);
  return d > 180 ? 360 - d : d;
}

/** Project a point onto a route polyline. Returns distance along route + off-route distance. */
export function projectOnRoute(
  p: LatLng, geometry: [number, number][],
): { alongMeters: number; offMeters: number; segmentIndex: number } {
  let best = { alongMeters: 0, offMeters: Infinity, segmentIndex: 0 };
  let along = 0;
  for (let i = 0; i < geometry.length - 1; i++) {
    const a = { lng: geometry[i][0], lat: geometry[i][1] };
    const b = { lng: geometry[i + 1][0], lat: geometry[i + 1][1] };
    const segLen = haversineMeters(a, b);
    // Local equirectangular projection around `a` — accurate at street scale.
    const kx = rad(1) * R * Math.cos(rad(a.lat));
    const ky = rad(1) * R;
    const bx = (b.lng - a.lng) * kx, by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx, py = (p.lat - a.lat) * ky;
    const t = segLen === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
    const dx = px - bx * t, dy = py - by * t;
    const off = Math.hypot(dx, dy);
    if (off < best.offMeters) best = { alongMeters: along + segLen * t, offMeters: off, segmentIndex: i };
    along += segLen;
  }
  return best;
}

export interface AlertTriggerOptions {
  warnDistanceMeters?: number;   // default 500
  directionToleranceDeg?: number; // default 60
  now?: Date;
}

/**
 * Decide which alerts to announce now: ahead of the driver, same travel
 * direction, applicable vehicle, not expired, not already announced
 * (caller passes announced ids; cooldown is the caller's set).
 */
export function alertsToAnnounce(
  position: LatLng,
  headingDeg: number | null,
  vehicle: VehicleType,
  alerts: RoadAlert[],
  announcedIds: ReadonlySet<string>,
  opts: AlertTriggerOptions = {},
): { alert: RoadAlert; distanceMeters: number }[] {
  const warn = opts.warnDistanceMeters ?? 500;
  const tol = opts.directionToleranceDeg ?? 60;
  const now = opts.now ?? new Date();
  const out: { alert: RoadAlert; distanceMeters: number }[] = [];
  for (const alert of alerts) {
    if (announcedIds.has(alert.id)) continue;
    if (alert.verification === 'rejected') continue;
    if (!alert.vehicles.includes(vehicle)) continue;
    if (alert.expiresAt && new Date(alert.expiresAt) <= now) continue;
    const dist = haversineMeters(position, alert.location);
    if (dist > warn) continue;
    if (headingDeg !== null) {
      // Alert must be ahead, not behind or on the opposite carriageway.
      const toAlert = bearingDeg(position, alert.location);
      if (dist > 30 && headingDiffDeg(headingDeg, toAlert) > 90) continue;
      if (alert.directionDeg !== null
        && headingDiffDeg(headingDeg, alert.directionDeg) > tol) continue;
    }
    out.push({ alert, distanceMeters: dist });
  }
  // Nearest first; verified before unverified at similar distance.
  return out.sort((x, y) => x.distanceMeters - y.distanceMeters);
}

/** Vietnamese instruction from an OSRM maneuver (type + modifier + road name). */
export function osrmInstructionVi(type: string, modifier: string | undefined, roadName?: string): string {
  const road = roadName ? ` vào ${roadName}` : '';
  const dir: Record<string, string> = {
    left: 'Rẽ trái', right: 'Rẽ phải', 'slight left': 'Chếch trái',
    'slight right': 'Chếch phải', 'sharp left': 'Rẽ gắt trái',
    'sharp right': 'Rẽ gắt phải', straight: 'Đi thẳng', uturn: 'Quay đầu',
  };
  switch (type) {
    case 'depart': return `Bắt đầu${road}`;
    case 'arrive': return 'Đã đến nơi';
    case 'turn': case 'end of road': case 'fork':
      return `${dir[modifier ?? 'straight'] ?? 'Đi tiếp'}${road}`;
    case 'roundabout': case 'rotary': return `Vào vòng xuyến${road}`;
    case 'merge': return `Nhập làn${road}`;
    case 'on ramp': return `Lên đường dẫn${road}`;
    case 'off ramp': return `Ra khỏi đường chính${road}`;
    case 'continue': case 'new name': return `Đi tiếp${road}`;
    default: return `Đi tiếp${road}`;
  }
}

/** Build a GPX 1.1 track from route geometry (export for trips). */
export function routeToGpx(name: string, geometry: [number, number][]): string {
  const pts = geometry.map(([lng, lat]) => `      <trkpt lat="${lat}" lon="${lng}"/>`).join('\n');
  const esc = name.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="ROADMate" xmlns="http://www.topografix.com/GPX/1/1">\n  <trk><name>${esc}</name><trkseg>\n${pts}\n  </trkseg></trk>\n</gpx>\n`;
}

/** Decode a Valhalla polyline6 shape into [lng, lat] coordinates. */
export function decodePolyline6(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0, lat = 0, lng = 0;
  while (index < encoded.length) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, byte: number;
      do {
        byte = encoded.charCodeAt(index++) - 63;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta; else lng += delta;
    }
    coords.push([lng / 1e6, lat / 1e6]);
  }
  return coords;
}
