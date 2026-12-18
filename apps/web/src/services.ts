// External services. Every endpoint is configurable via VITE_* env vars.
// Defaults are public OSM community services for development only —
// production must self-host (see docs/DATA_SOURCES.md) and respect usage policies.
import type { LatLng, Place, RoadAlert, RouteResult, VehicleType, Maneuver } from '@roadmate/shared';
import { decodePolyline6, osrmInstructionVi } from '@roadmate/navigation';

const env = import.meta.env;
export const CONFIG = {
  searchUrl: (env.VITE_SEARCH_URL as string) || 'https://nominatim.openstreetmap.org',
  valhallaUrl: (env.VITE_VALHALLA_URL as string) || '',
  osrmUrl: (env.VITE_OSRM_URL as string) || 'https://router.project-osrm.org',
  apiUrl: (env.VITE_API_URL as string) || '',
  overpassUrl: (env.VITE_OVERPASS_URL as string) || 'https://overpass-api.de/api/interpreter',
  mapStyleUrl: (env.VITE_MAP_STYLE_URL as string) || '',
};

/** Vietnam-bounded place search. Works with or without diacritics (Nominatim). */
export async function searchPlaces(query: string): Promise<Place[]> {
  const url = `${CONFIG.searchUrl}/search?format=jsonv2&limit=8&countrycodes=vn`
    + `&accept-language=vi&addressdetails=1&q=${encodeURIComponent(query)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!res.ok) throw new Error(`Tìm kiếm lỗi ${res.status}`);
  const data = await res.json() as any[];
  return data.map((d) => ({
    id: `osm-${d.osm_type}-${d.osm_id}`,
    name: d.name || String(d.display_name).split(',')[0],
    address: d.display_name,
    location: { lat: Number(d.lat), lng: Number(d.lon) },
    category: d.type,
    source: 'search' as const,
  }));
}

export async function reverseGeocode(p: LatLng): Promise<string> {
  try {
    const res = await fetch(`${CONFIG.searchUrl}/reverse?format=jsonv2&lat=${p.lat}&lon=${p.lng}&accept-language=vi`);
    if (!res.ok) return 'Điểm trên bản đồ';
    const d = await res.json() as any;
    return d.name || String(d.display_name || 'Điểm trên bản đồ').split(',').slice(0, 2).join(',');
  } catch { return 'Điểm trên bản đồ'; }
}

export interface RouteOptions {
  vehicle: VehicleType;
  avoidTolls: boolean;
  avoidFerries: boolean;
  waypoints: LatLng[];
}

/** Real routing: Valhalla when configured (true motorcycle costing), else OSRM demo. */
export async function fetchRoutes(origin: LatLng, dest: LatLng, opts: RouteOptions): Promise<RouteResult[]> {
  if (CONFIG.valhallaUrl) return fetchValhallaRoutes(origin, dest, opts);
  return fetchOsrmRoutes(origin, dest, opts);
}

async function fetchOsrmRoutes(origin: LatLng, dest: LatLng, opts: RouteOptions): Promise<RouteResult[]> {
  const pts = [origin, ...opts.waypoints, dest].map((p) => `${p.lng},${p.lat}`).join(';');
  const exclude = [opts.avoidTolls && 'toll', opts.avoidFerries && 'ferry'].filter(Boolean).join(',');
  const url = `${CONFIG.osrmUrl}/route/v1/driving/${pts}?overview=full&geometries=geojson`
    + `&steps=true&alternatives=3${exclude ? `&exclude=${exclude}` : ''}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Định tuyến lỗi ${res.status}`);
  const data = await res.json() as any;
  if (data.code !== 'Ok' || !data.routes?.length) throw new Error('Không tìm thấy đường đi');
  return data.routes.map((r: any) => {
    const maneuvers: Maneuver[] = [];
    let at = 0;
    for (const leg of r.legs) {
      for (const step of leg.steps) {
        maneuvers.push({
          atMeters: at,
          distanceMeters: step.distance,
          instructionVi: osrmInstructionVi(step.maneuver.type, step.maneuver.modifier, step.name || undefined),
          roadName: step.name || undefined,
          location: { lng: step.maneuver.location[0], lat: step.maneuver.location[1] },
          type: step.maneuver.type,
        });
        at += step.distance;
      }
    }
    return {
      geometry: r.geometry.coordinates,
      distanceMeters: r.distance,
      durationSeconds: r.duration,
      maneuvers,
      engine: 'osrm-demo' as const,
      vehicle: opts.vehicle,
      // OSRM public demo has no motorcycle profile — never pretend otherwise.
      motorcycleProfileApplied: false,
      summary: r.legs.map((l: any) => l.summary).filter(Boolean).join(' · '),
    };
  });
}

async function fetchValhallaRoutes(origin: LatLng, dest: LatLng, opts: RouteOptions): Promise<RouteResult[]> {
  const costing = opts.vehicle === 'motorcycle' ? 'motorcycle' : 'auto';
  const body = {
    locations: [origin, ...opts.waypoints, dest].map((p) => ({ lat: p.lat, lon: p.lng })),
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
  };
  const res = await fetch(`${CONFIG.valhallaUrl}/route`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Valhalla lỗi ${res.status}`);
  const data = await res.json() as any;
  const trips = [data.trip, ...(data.alternates ?? []).map((a: any) => a.trip)].filter(Boolean);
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
          atMeters: at,
          distanceMeters: m.length * 1000,
          instructionVi: m.instruction,
          roadName: m.street_names?.[0],
          location: { lng: loc[0], lat: loc[1] },
          type: String(m.type),
        });
        at += m.length * 1000;
      }
    }
    return {
      geometry,
      distanceMeters: trip.summary.length * 1000,
      durationSeconds: trip.summary.time,
      maneuvers,
      engine: 'valhalla' as const,
      vehicle: opts.vehicle,
      motorcycleProfileApplied: opts.vehicle === 'motorcycle',
      summary: trip.summary ? undefined : undefined,
    };
  });
}

export const POI_CATEGORIES: { id: string; labelVi: string; overpass: string }[] = [
  { id: 'fuel', labelVi: '⛽ Cây xăng', overpass: '["amenity"="fuel"]' },
  { id: 'repair', labelVi: '🔧 Sửa xe', overpass: '["shop"~"motorcycle|car_repair"]' },
  { id: 'charging', labelVi: '🔌 Sạc EV', overpass: '["amenity"="charging_station"]' },
  { id: 'hospital', labelVi: '🏥 Bệnh viện', overpass: '["amenity"~"hospital|clinic"]' },
  { id: 'pharmacy', labelVi: '💊 Nhà thuốc', overpass: '["amenity"="pharmacy"]' },
  { id: 'food', labelVi: '🍜 Ăn uống', overpass: '["amenity"~"restaurant|cafe|fast_food"]' },
  { id: 'hotel', labelVi: '🛏️ Lưu trú', overpass: '["tourism"~"hotel|guest_house|hostel"]' },
  { id: 'attraction', labelVi: '🏞️ Điểm đến', overpass: '["tourism"~"attraction|viewpoint|museum"]' },
  { id: 'camping', labelVi: '⛺ Cắm trại', overpass: '["tourism"="camp_site"]' },
];

/** Nearby POIs from OpenStreetMap via Overpass. Real data only; empty means none mapped. */
export async function nearbyPois(center: LatLng, categoryId: string, radiusM = 4000): Promise<Place[]> {
  const cat = POI_CATEGORIES.find((c) => c.id === categoryId);
  if (!cat) return [];
  const q = `[out:json][timeout:20];(node${cat.overpass}(around:${radiusM},${center.lat},${center.lng});`
    + `way${cat.overpass}(around:${radiusM},${center.lat},${center.lng}););out center 40;`;
  const res = await fetch(CONFIG.overpassUrl, { method: 'POST', body: `data=${encodeURIComponent(q)}` });
  if (!res.ok) throw new Error(`Overpass lỗi ${res.status}`);
  const data = await res.json() as any;
  return (data.elements ?? [])
    .map((e: any) => ({
      id: `poi-${e.type}-${e.id}`,
      name: e.tags?.name || cat.labelVi.replace(/^\S+\s/, ''),
      address: e.tags?.['addr:street'],
      location: { lat: e.lat ?? e.center?.lat, lng: e.lon ?? e.center?.lon },
      category: categoryId,
      source: 'poi' as const,
    }))
    .filter((p: Place) => isFinite(p.location.lat) && isFinite(p.location.lng));
}

/** Alerts come only from the ROADMate API. No API configured => no alerts, never invented. */
export async function fetchAlerts(center: LatLng, vehicle: VehicleType): Promise<RoadAlert[]> {
  if (!CONFIG.apiUrl) return [];
  const res = await fetch(`${CONFIG.apiUrl}/v1/alerts/near?lat=${center.lat}&lng=${center.lng}&radius=5000&vehicle=${vehicle}`);
  if (!res.ok) return [];
  const data = await res.json() as any;
  return data.alerts ?? [];
}

export async function postReport(report: {
  category: string; location: LatLng; description?: string;
}): Promise<boolean> {
  if (!CONFIG.apiUrl) return false;
  try {
    const res = await fetch(`${CONFIG.apiUrl}/v1/reports`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(report),
    });
    return res.ok;
  } catch { return false; }
}
