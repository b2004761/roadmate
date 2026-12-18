// Android navigation core. Mirrors packages/navigation + packages/shared
// (kept standalone so the Expo app installs/builds independently of the
// monorepo workspaces; logic is identical and unit-tested in ../../test).
// No fabricated data: alerts only trigger from real API records passed in.

export interface LatLng { lat: number; lng: number }
export type VehicleType = 'motorcycle' | 'car';

export interface Place {
  id: string; name: string; address?: string; location: LatLng;
}

export interface Maneuver {
  atMeters: number; distanceMeters: number; instructionVi: string;
  roadName?: string; location: LatLng; type: string;
}

export interface RouteResult {
  geometry: [number, number][];
  distanceMeters: number; durationSeconds: number;
  maneuvers: Maneuver[];
  engine: 'valhalla' | 'osrm-demo';
  vehicle: VehicleType;
  motorcycleProfileApplied: boolean;
  summary?: string;
}

export interface RoadAlert {
  id: string; category: string; location: LatLng;
  directionDeg: number | null; vehicles: VehicleType[];
  speedLimitKmh?: number; source: string;
  verification: 'verified' | 'community' | 'unverified' | 'rejected';
  expiresAt: string | null;
}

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

export function headingDiffDeg(a: number, b: number): number {
  const d = Math.abs((a - b) % 360);
  return d > 180 ? 360 - d : d;
}

export function projectOnRoute(
  p: LatLng, geometry: [number, number][],
): { alongMeters: number; offMeters: number; segmentIndex: number } {
  let best = { alongMeters: 0, offMeters: Infinity, segmentIndex: 0 };
  let along = 0;
  for (let i = 0; i < geometry.length - 1; i++) {
    const a = { lng: geometry[i][0], lat: geometry[i][1] };
    const b = { lng: geometry[i + 1][0], lat: geometry[i + 1][1] };
    const segLen = haversineMeters(a, b);
    const kx = rad(1) * R * Math.cos(rad(a.lat));
    const ky = rad(1) * R;
    const bx = (b.lng - a.lng) * kx, by = (b.lat - a.lat) * ky;
    const px = (p.lng - a.lng) * kx, py = (p.lat - a.lat) * ky;
    const t = segLen === 0 ? 0 : Math.max(0, Math.min(1, (px * bx + py * by) / (bx * bx + by * by || 1)));
    const off = Math.hypot(px - bx * t, py - by * t);
    if (off < best.offMeters) best = { alongMeters: along + segLen * t, offMeters: off, segmentIndex: i };
    along += segLen;
  }
  return best;
}

export function formatDistanceVi(meters: number): string {
  if (!isFinite(meters)) return '—';
  if (meters < 950) return `${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `${km >= 100 ? Math.round(km) : km.toFixed(1).replace('.', ',')} km`;
}

export function formatDurationVi(seconds: number): string {
  const min = Math.round(seconds / 60);
  if (min < 60) return `${min} phút`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} giờ ${m} phút` : `${h} giờ`;
}

/** Direction-aware, ahead-only, deduplicated alert triggering. */
export function alertsToAnnounce(
  position: LatLng, headingDeg: number | null, vehicle: VehicleType,
  alerts: RoadAlert[], announcedIds: ReadonlySet<string>,
  warnDistanceMeters = 500,
): { alert: RoadAlert; distanceMeters: number }[] {
  const now = Date.now();
  const out: { alert: RoadAlert; distanceMeters: number }[] = [];
  for (const alert of alerts) {
    if (announcedIds.has(alert.id) || alert.verification === 'rejected') continue;
    if (!alert.vehicles.includes(vehicle)) continue;
    if (alert.expiresAt && new Date(alert.expiresAt).getTime() <= now) continue;
    const dist = haversineMeters(position, alert.location);
    if (dist > warnDistanceMeters) continue;
    if (headingDeg !== null) {
      if (dist > 30 && headingDiffDeg(headingDeg, bearingDeg(position, alert.location)) > 90) continue;
      if (alert.directionDeg !== null && headingDiffDeg(headingDeg, alert.directionDeg) > 60) continue;
    }
    out.push({ alert, distanceMeters: dist });
  }
  return out.sort((x, y) => x.distanceMeters - y.distanceMeters);
}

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
    default: return `Đi tiếp${road}`;
  }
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

export function parseOsrmRoutes(data: any, vehicle: VehicleType): RouteResult[] {
  if (data?.code !== 'Ok' || !data.routes?.length) throw new Error('Không tìm thấy đường đi');
  return data.routes.map((r: any) => {
    const maneuvers: Maneuver[] = [];
    let at = 0;
    for (const leg of r.legs) {
      for (const step of leg.steps) {
        maneuvers.push({
          atMeters: at, distanceMeters: step.distance,
          instructionVi: osrmInstructionVi(step.maneuver.type, step.maneuver.modifier, step.name || undefined),
          roadName: step.name || undefined,
          location: { lng: step.maneuver.location[0], lat: step.maneuver.location[1] },
          type: step.maneuver.type,
        });
        at += step.distance;
      }
    }
    return {
      geometry: r.geometry.coordinates, distanceMeters: r.distance,
      durationSeconds: r.duration, maneuvers, engine: 'osrm-demo' as const,
      vehicle, motorcycleProfileApplied: false,
      summary: r.legs.map((l: any) => l.summary).filter(Boolean).join(' · '),
    };
  });
}

export function parseValhallaRoutes(data: any, vehicle: VehicleType): RouteResult[] {
  const trips = [data?.trip, ...(data?.alternates ?? []).map((a: any) => a.trip)].filter(Boolean);
  if (!trips.length) throw new Error('Không tìm thấy đường đi');
  return trips.map((trip: any) => {
    const geometry: [number, number][] = [];
    const maneuvers: Maneuver[] = [];
    let at = 0;
    for (const leg of trip.legs) {
      const shape = decodePolyline6(leg.shape);
      geometry.push(...shape);
      for (const m of leg.maneuvers) {
        const loc = shape[m.begin_shape_index] ?? shape[0];
        maneuvers.push({
          atMeters: at, distanceMeters: m.length * 1000, instructionVi: m.instruction,
          roadName: m.street_names?.[0],
          location: { lng: loc[0], lat: loc[1] }, type: String(m.type),
        });
        at += m.length * 1000;
      }
    }
    return {
      geometry, distanceMeters: trip.summary.length * 1000,
      durationSeconds: trip.summary.time, maneuvers, engine: 'valhalla' as const,
      vehicle, motorcycleProfileApplied: vehicle === 'motorcycle',
    };
  });
}

export interface NavConfig { valhallaUrl?: string; apiUrl?: string; searchUrl?: string }

export async function searchPlaces(query: string, cfg: NavConfig): Promise<Place[]> {
  const base = cfg.searchUrl || 'https://nominatim.openstreetmap.org';
  const res = await fetch(
    `${base}/search?format=jsonv2&limit=6&countrycodes=vn&accept-language=vi&addressdetails=1&q=${encodeURIComponent(query)}`,
    { headers: { Accept: 'application/json' } },
  );
  if (!res.ok) throw new Error(`Tìm kiếm lỗi ${res.status}`);
  const data = await res.json() as any[];
  return data.map((d) => ({
    id: `osm-${d.osm_type}-${d.osm_id}`,
    name: d.name || String(d.display_name).split(',')[0],
    address: d.display_name,
    location: { lat: Number(d.lat), lng: Number(d.lon) },
  }));
}

export async function fetchRoutes(
  origin: LatLng, dest: LatLng,
  opts: { vehicle: VehicleType; avoidTolls: boolean; avoidFerries: boolean },
  cfg: NavConfig,
): Promise<RouteResult[]> {
  if (cfg.valhallaUrl) {
    const costing = opts.vehicle === 'motorcycle' ? 'motorcycle' : 'auto';
    const res = await fetch(`${cfg.valhallaUrl}/route`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locations: [{ lat: origin.lat, lon: origin.lng }, { lat: dest.lat, lon: dest.lng }],
        costing,
        costing_options: {
          [costing]: {
            use_tolls: opts.avoidTolls ? 0 : 0.5,
            use_ferry: opts.avoidFerries ? 0 : 0.5,
            ...(opts.vehicle === 'motorcycle' ? { use_trails: 0.2, use_living_streets: 0.5 } : {}),
          },
        },
        alternates: 2,
        directions_options: { language: 'vi-VN', units: 'kilometers' },
      }),
    });
    if (!res.ok) throw new Error(`Valhalla lỗi ${res.status}`);
    return parseValhallaRoutes(await res.json(), opts.vehicle);
  }
  const exclude = [opts.avoidTolls && 'toll', opts.avoidFerries && 'ferry'].filter(Boolean).join(',');
  const res = await fetch(
    `https://router.project-osrm.org/route/v1/driving/${origin.lng},${origin.lat};${dest.lng},${dest.lat}`
    + `?overview=full&geometries=geojson&steps=true&alternatives=3${exclude ? `&exclude=${exclude}` : ''}`,
  );
  if (!res.ok) throw new Error(`Định tuyến lỗi ${res.status}`);
  return parseOsrmRoutes(await res.json(), opts.vehicle);
}

export async function fetchAlerts(center: LatLng, vehicle: VehicleType, cfg: NavConfig): Promise<RoadAlert[]> {
  if (!cfg.apiUrl) return [];
  try {
    const res = await fetch(`${cfg.apiUrl}/v1/alerts/near?lat=${center.lat}&lng=${center.lng}&radius=5000&vehicle=${vehicle}`);
    if (!res.ok) return [];
    return (await res.json() as any).alerts ?? [];
  } catch { return []; }
}

export function routeBounds(geometry: [number, number][]): { ne: [number, number]; sw: [number, number] } {
  let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
  for (const [lng, lat] of geometry) {
    minLng = Math.min(minLng, lng); maxLng = Math.max(maxLng, lng);
    minLat = Math.min(minLat, lat); maxLat = Math.max(maxLat, lat);
  }
  return { ne: [maxLng, maxLat], sw: [minLng, minLat] };
}
