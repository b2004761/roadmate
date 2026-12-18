import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { CommunityReport, LatLng, Place, RoadAlert, RouteResult, VehicleType } from '@roadmate/shared';
import {
  ALERT_LABELS_VI, REPORT_LABELS_VI, foldVietnamese, formatDistanceVi, formatDurationVi,
} from '@roadmate/shared';
import { alertsToAnnounce, bearingDeg, haversineMeters, projectOnRoute, routeToGpx } from '@roadmate/navigation';
import { MAP_STYLES, VIETNAM_CENTER } from '@roadmate/map-engine';
import { CONFIG, POI_CATEGORIES, fetchAlerts, fetchRoutes, nearbyPois, postReport, reverseGeocode, searchPlaces } from './services';
import {
  apiConfigured, currentUser, deleteSavedPlace, deleteTrip, login, logout, register,
  restoreSession, syncSavedPlaces, syncTrips, type AuthUser,
} from './auth';

interface GpsState { pos: LatLng; speedKmh: number | null; heading: number | null; accuracy: number }
interface SavedTrip { id: string; name: string; distanceMeters: number; durationSeconds: number; geometry: [number, number][]; createdAt: string }

const load = <T,>(key: string, fallback: T): T => {
  try { return JSON.parse(localStorage.getItem(key) || '') as T; } catch { return fallback; }
};
const save = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

function speakVi(text: string) {
  try {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'vi-VN';
    const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith('vi'));
    if (voice) u.voice = voice;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* voice is best-effort on web */ }
}

function SearchBox(props: {
  placeholder: string; value: string; onText: (s: string) => void;
  onSelect: (p: Place) => void; saved: Place[];
}) {
  const [results, setResults] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<number>();
  const onChange = (s: string) => {
    props.onText(s);
    window.clearTimeout(timer.current);
    if (s.trim().length < 2) { setResults([]); return; }
    const local = props.saved.filter((p) => foldVietnamese(p.name).includes(foldVietnamese(s)));
    timer.current = window.setTimeout(async () => {
      try { setResults([...local, ...(await searchPlaces(s))]); setOpen(true); }
      catch { setResults(local); setOpen(true); }
    }, 450);
  };
  return (
    <div className="searchbox">
      <input value={props.value} placeholder={props.placeholder}
        onChange={(e) => onChange(e.target.value)} onFocus={() => results.length && setOpen(true)} />
      {open && results.length > 0 && (
        <ul className="suggestions">
          {results.map((p) => (
            <li key={p.id} onClick={() => { props.onSelect(p); setOpen(false); }}>
              <b>{p.name}</b><small>{p.address || ''}</small>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function App() {
  const mapRef = useRef<maplibregl.Map | null>(null);
  const mapEl = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<'route' | 'explore' | 'saved' | 'report'>('route');
  const [vehicle, setVehicle] = useState<VehicleType>('motorcycle');
  const [styleId, setStyleId] = useState('liberty');
  const [gps, setGps] = useState<GpsState | null>(null);
  const [gpsError, setGpsError] = useState('');
  const [follow, setFollow] = useState(false);
  const watchId = useRef<number | null>(null);

  const [originText, setOriginText] = useState('');
  const [destText, setDestText] = useState('');
  const [origin, setOrigin] = useState<Place | null>(null); // null = my GPS
  const [dest, setDest] = useState<Place | null>(null);
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [avoidFerries, setAvoidFerries] = useState(false);
  const [routes, setRoutes] = useState<RouteResult[]>([]);
  const [routeIdx, setRouteIdx] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const [pois, setPois] = useState<Place[]>([]);
  const [poiCat, setPoiCat] = useState('fuel');
  const [savedPlaces, setSavedPlaces] = useState<Place[]>(() => load('roadmate.saved', []));
  const [trips, setTrips] = useState<SavedTrip[]>(() => load('roadmate.trips', []));
  const [reports, setReports] = useState<CommunityReport[]>(() => load('roadmate.reports', []));
  const [reportCat, setReportCat] = useState<CommunityReport['category']>('flood');
  const [reportNote, setReportNote] = useState('');
  const [alerts, setAlerts] = useState<RoadAlert[]>([]);
  const [user, setUser] = useState<AuthUser | null>(currentUser());
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [syncNote, setSyncNote] = useState('');
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheetFull, setSheetFull] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() =>
    (localStorage.getItem('roadmate.theme') as 'dark' | 'light') || 'dark');

  const [navigating, setNavigating] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [progress, setProgress] = useState<{ along: number; off: number } | null>(null);
  const announced = useRef<Set<string>>(new Set());
  const lastReroute = useRef(0);

  const route = routes[routeIdx] ?? null;

  const addLayers = useCallback((map: maplibregl.Map) => {
    const add = (id: string, type: string, paint: any, layout?: any) => {
      if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } as any });
      if (!map.getLayer(id)) map.addLayer({ id, type, source: id, paint, ...(layout ? { layout } : {}) } as any);
    };
    add('route-alt', 'line', { 'line-color': '#64748b', 'line-width': 5, 'line-opacity': 0.7 }, { 'line-cap': 'round', 'line-join': 'round' });
    // White casing under the route so the line stays readable on any basemap.
    if (!map.getSource('route-casing')) map.addSource('route-casing', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } as any });
    if (!map.getLayer('route-casing')) map.addLayer({
      id: 'route-casing', type: 'line', source: 'route-casing',
      paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 7, 17, 13], 'line-opacity': 0.9 },
      layout: { 'line-cap': 'round', 'line-join': 'round' },
    } as any);
    add('route', 'line',
      { 'line-color': '#16a34a', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 4.5, 17, 8.5], 'line-opacity': 0.98 },
      { 'line-cap': 'round', 'line-join': 'round' });
    add('poi', 'circle', { 'circle-radius': 7, 'circle-color': '#f59e0b', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 });
    add('reports', 'circle', { 'circle-radius': 8, 'circle-color': '#ef4444', 'circle-stroke-color': '#fff', 'circle-stroke-width': 2 });
    add('points', 'circle', { 'circle-radius': 9, 'circle-color': '#38bdf8', 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 });
    add('gps', 'circle', { 'circle-radius': 10, 'circle-color': '#2563eb', 'circle-stroke-color': '#fff', 'circle-stroke-width': 4 });
    // Direction arrow shown while navigating (rotates with travel heading).
    if (!map.hasImage('nav-arrow')) {
      const c = document.createElement('canvas'); c.width = 72; c.height = 72;
      const ctx = c.getContext('2d')!;
      ctx.beginPath();
      ctx.moveTo(36, 4); ctx.lineTo(58, 62); ctx.lineTo(36, 48); ctx.lineTo(14, 62); ctx.closePath();
      ctx.fillStyle = '#2563eb'; ctx.fill();
      ctx.lineWidth = 6; ctx.strokeStyle = '#ffffff'; ctx.lineJoin = 'round'; ctx.stroke();
      map.addImage('nav-arrow', ctx.getImageData(0, 0, 72, 72), { pixelRatio: 2 });
    }
    if (!map.getLayer('gps-arrow')) map.addLayer({
      id: 'gps-arrow', type: 'symbol', source: 'gps',
      layout: {
        'icon-image': 'nav-arrow', 'icon-size': 1,
        'icon-rotate': ['coalesce', ['get', 'heading'], 0],
        'icon-rotation-alignment': 'map', 'icon-allow-overlap': true,
        visibility: 'none',
      },
    } as any);
  }, []);

  useEffect(() => {
    if (!mapEl.current || mapRef.current) return;
    const map = new maplibregl.Map({
      container: mapEl.current,
      style: CONFIG.mapStyleUrl || MAP_STYLES[0].url,
      center: [VIETNAM_CENTER.lng, VIETNAM_CENTER.lat],
      zoom: 5.6,
      attributionControl: { compact: true },
    });
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
    map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
    map.on('style.load', () => addLayers(map));
    map.on('load', () => addLayers(map));
    map.on('dragstart', () => setFollow(false));
    map.on('click', async (e) => {
      const p = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      const name = await reverseGeocode(p);
      setDest({ id: `map-${Date.now()}`, name, location: p, source: 'map' });
      setDestText(name);
      setTab('route');
    });
    mapRef.current = map;
  }, [addLayers]);

  const setSource = (id: string, features: any[]) => {
    const src = mapRef.current?.getSource(id) as maplibregl.GeoJSONSource | undefined;
    src?.setData({ type: 'FeatureCollection', features } as any);
  };
  const lineFeature = (geometry: [number, number][]) => ({
    type: 'Feature', geometry: { type: 'LineString', coordinates: geometry }, properties: {},
  });
  const pointFeature = (p: LatLng) => ({
    type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: {},
  });

  useEffect(() => {
    setSource('route', route ? [lineFeature(route.geometry)] : []);
    setSource('route-casing', route ? [lineFeature(route.geometry)] : []);
    setSource('route-alt', routes.filter((_, i) => i !== routeIdx).map((r) => lineFeature(r.geometry)));
  }, [routes, routeIdx]); // eslint-disable-line react-hooks/exhaustive-deps

  // While navigating: arrow marker instead of the dot, alternatives faded.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !map.getLayer('gps-arrow')) return;
    map.setLayoutProperty('gps-arrow', 'visibility', navigating ? 'visible' : 'none');
    if (map.getLayer('gps')) map.setLayoutProperty('gps', 'visibility', navigating ? 'none' : 'visible');
    if (map.getLayer('route-alt')) map.setPaintProperty('route-alt', 'line-opacity', navigating ? 0.25 : 0.7);
  }, [navigating]);

  useEffect(() => {
    setSource('points', [origin?.location, dest?.location].filter(Boolean).map((p) => pointFeature(p as LatLng)));
  }, [origin, dest]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { setSource('poi', pois.map((p) => pointFeature(p.location))); }, [pois]); // eslint-disable-line
  useEffect(() => { setSource('reports', reports.map((r) => pointFeature(r.location))); }, [reports]); // eslint-disable-line
  useEffect(() => {
    if (!gps) return;
    let heading = gps.heading;
    if (heading == null && navigating && route) {
      const proj = projectOnRoute(gps.pos, route.geometry);
      const a = route.geometry[proj.segmentIndex];
      const b = route.geometry[Math.min(proj.segmentIndex + 1, route.geometry.length - 1)];
      if (a && b) heading = bearingDeg({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });
    }
    setSource('gps', [{
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [gps.pos.lng, gps.pos.lat] },
      properties: { heading: heading ?? 0 },
    }]);
  }, [gps, navigating, route]); // eslint-disable-line

  const startGps = useCallback(() => {
    if (!('geolocation' in navigator)) { setGpsError('Trình duyệt không hỗ trợ GPS'); return; }
    if (watchId.current !== null) return;
    watchId.current = navigator.geolocation.watchPosition(
      (pos) => {
        setGpsError('');
        setGps({
          pos: { lat: pos.coords.latitude, lng: pos.coords.longitude },
          speedKmh: pos.coords.speed != null && pos.coords.speed >= 0 ? pos.coords.speed * 3.6 : null,
          heading: pos.coords.heading != null && !Number.isNaN(pos.coords.heading) ? pos.coords.heading : null,
          accuracy: pos.coords.accuracy,
        });
      },
      (err) => setGpsError(err.code === 1 ? 'Bạn chưa cấp quyền vị trí' : 'Không lấy được GPS'),
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 },
    );
  }, []);

  useEffect(() => {
    if (!gps || !follow || !mapRef.current) return;
    const map = mapRef.current;
    if (navigating) {
      let heading = gps.heading;
      if (heading == null && route) {
        const proj = projectOnRoute(gps.pos, route.geometry);
        const a = route.geometry[proj.segmentIndex];
        const b = route.geometry[Math.min(proj.segmentIndex + 1, route.geometry.length - 1)];
        if (a && b) heading = bearingDeg({ lng: a[0], lat: a[1] }, { lng: b[0], lat: b[1] });
      }
      const speed = gps.speedKmh ?? 0;
      map.easeTo({
        center: [gps.pos.lng, gps.pos.lat],
        // Closer when slow (city turns), wider when fast (see further ahead).
        zoom: speed < 25 ? 17 : speed < 55 ? 16.3 : 15.4,
        bearing: heading ?? map.getBearing(),
        pitch: 50,
        // Position the arrow in the lower third so the road ahead fills
        // the screen instead of centring on the user.
        padding: { top: Math.round(window.innerHeight * 0.38), bottom: 90, left: 0, right: 0 },
        duration: 700,
      });
    } else {
      map.easeTo({
        center: [gps.pos.lng, gps.pos.lat],
        zoom: Math.max(map.getZoom(), 15),
        pitch: 0,
        padding: { top: 0, bottom: 0, left: 0, right: 0 },
        duration: 700,
      });
    }
  }, [gps, follow, navigating, route]);

  const planRoute = useCallback(async (fromOverride?: LatLng) => {
    setError('');
    const from = fromOverride ?? origin?.location ?? gps?.pos;
    if (!from) { setError('Hãy bật GPS hoặc chọn điểm đi'); startGps(); return; }
    if (!dest) { setError('Hãy chọn điểm đến (tìm kiếm hoặc chạm lên bản đồ)'); return; }
    setBusy('Đang tìm đường…');
    try {
      const found = await fetchRoutes(from, dest.location, {
        vehicle, avoidTolls, avoidFerries, waypoints: [],
      });
      setRoutes(found);
      setRouteIdx(0);
      const bounds = new maplibregl.LngLatBounds();
      found[0].geometry.forEach((c) => bounds.extend(c as any));
      mapRef.current?.fitBounds(bounds, { padding: 60, duration: 800 });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không tìm được đường');
    } finally { setBusy(''); }
  }, [origin, gps, dest, vehicle, avoidTolls, avoidFerries, startGps]);

  // Navigation progress, deviation reroute, arrival, alert announcements.
  useEffect(() => {
    if (!navigating || !gps || !route) return;
    const proj = projectOnRoute(gps.pos, route.geometry);
    setProgress({ along: proj.alongMeters, off: proj.offMeters });
    const remaining = route.distanceMeters - proj.alongMeters;
    if (remaining < 40) {
      setNavigating(false); setFollow(false); setPanelOpen(true);
      mapRef.current?.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
      if (voiceOn) speakVi('Đã đến nơi');
      return;
    }
    if (proj.offMeters > 60 && Date.now() - lastReroute.current > 15000) {
      lastReroute.current = Date.now();
      void planRoute(gps.pos);
    }
    const next = route.maneuvers.find((m) => m.atMeters > proj.alongMeters + 15);
    if (next && voiceOn) {
      const dist = next.atMeters - proj.alongMeters;
      const key300 = `${next.atMeters}-300`, key50 = `${next.atMeters}-50`;
      if (dist < 320 && dist > 120 && !announced.current.has(key300)) {
        announced.current.add(key300);
        speakVi(`Sau ${formatDistanceVi(dist)}, ${next.instructionVi}`);
      } else if (dist <= 70 && !announced.current.has(key50)) {
        announced.current.add(key50);
        speakVi(next.instructionVi);
      }
    }
    const toAnnounce = alertsToAnnounce(gps.pos, gps.heading, vehicle, alerts, announced.current);
    for (const { alert, distanceMeters } of toAnnounce) {
      announced.current.add(alert.id);
      if (voiceOn) {
        const label = alert.category === 'speed_limit' && alert.speedLimitKmh
          ? `Giới hạn tốc độ ${alert.speedLimitKmh} ki lô mét giờ`
          : ALERT_LABELS_VI[alert.category];
        speakVi(`Sau ${formatDistanceVi(distanceMeters)}, ${label}${alert.verification !== 'verified' ? ' (chưa xác minh)' : ''}`);
      }
    }
  }, [gps, navigating, route, voiceOn, alerts, vehicle, planRoute]);

  // Fetch alerts around GPS when an API is configured (never invented locally).
  useEffect(() => {
    if (!gps || !CONFIG.apiUrl) return;
    const t = window.setTimeout(() => { void fetchAlerts(gps.pos, vehicle).then(setAlerts); }, 800);
    return () => window.clearTimeout(t);
  }, [gps?.pos.lat, gps?.pos.lng, vehicle]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextManeuver = useMemo(() => {
    if (!route || !progress) return route?.maneuvers[1] ?? route?.maneuvers[0];
    return route.maneuvers.find((m) => m.atMeters > progress.along + 15) ?? route.maneuvers.at(-1);
  }, [route, progress]);
  const remainingMeters = route && progress ? Math.max(0, route.distanceMeters - progress.along) : route?.distanceMeters ?? 0;
  const remainingSeconds = route && route.distanceMeters > 0
    ? route.durationSeconds * (remainingMeters / route.distanceMeters) : 0;
  const verifiedSpeedLimit = useMemo(() => {
    if (!gps) return null;
    const near = alerts.filter((a) => a.category === 'speed_limit' && a.verification === 'verified'
      && a.speedLimitKmh && haversineMeters(gps.pos, a.location) < 400);
    return near[0]?.speedLimitKmh ?? null;
  }, [alerts, gps]);

  const runSync = useCallback(async () => {
    try {
      const places = await syncSavedPlaces(load<Place[]>('roadmate.saved', []));
      setSavedPlaces(places); save('roadmate.saved', places);
      const syncedTrips = await syncTrips(load<SavedTrip[]>('roadmate.trips', []), vehicle);
      setTrips(syncedTrips); save('roadmate.trips', syncedTrips);
      setSyncNote('Đã đồng bộ với máy chủ ✓');
    } catch { setSyncNote('Chưa đồng bộ được — dữ liệu vẫn lưu trên máy này'); }
  }, [vehicle]);

  useEffect(() => {
    if (!apiConfigured()) return;
    void restoreSession().then((u) => { setUser(u); if (u) void runSync(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const submitAuth = async () => {
    setError('');
    try {
      const u = authMode === 'login'
        ? await login(authEmail.trim(), authPassword)
        : await register(authEmail.trim(), authPassword, authName.trim() || authEmail.split('@')[0]);
      setUser(u);
      setAuthPassword('');
      await runSync();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không đăng nhập được'); }
  };

  const explore = async (cat: string) => {
    setPoiCat(cat);
    const center = gps?.pos ?? (() => { const c = mapRef.current?.getCenter(); return c ? { lat: c.lat, lng: c.lng } : VIETNAM_CENTER; })();
    setBusy('Đang tìm quanh đây…');
    try { setPois(await nearbyPois(center, cat)); }
    catch { setError('Không tải được điểm đến quanh đây'); }
    finally { setBusy(''); }
  };

  const submitReport = async () => {
    const center = mapRef.current?.getCenter();
    const location = gps?.pos ?? (center ? { lat: center.lat, lng: center.lng } : VIETNAM_CENTER);
    const report: CommunityReport = {
      id: `local-${Date.now()}`, category: reportCat, location,
      description: reportNote || undefined, verification: 'unverified',
      confirmations: 0, rejections: 0,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 6 * 3600_000).toISOString(),
    };
    const next = [report, ...reports];
    setReports(next); save('roadmate.reports', next);
    setReportNote('');
    const sent = await postReport({ category: reportCat, location, description: report.description });
    setError(sent ? 'Đã gửi báo cáo (chờ xác minh cộng đồng)' : 'Đã lưu báo cáo trên máy — chưa cấu hình máy chủ ROADMate');
  };

  const downloadGpx = () => {
    if (!route) return;
    const blob = new Blob([routeToGpx(dest?.name || 'ROADMate', route.geometry)], { type: 'application/gpx+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'roadmate-route.gpx';
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const endNavigation = () => {
    setNavigating(false); setFollow(false); setPanelOpen(true);
    mapRef.current?.easeTo({ pitch: 0, bearing: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 } });
  };
  const maneuverArrow = (instruction?: string) => {
    if (!instruction) return '↑';
    if (instruction.includes('trái')) return '↰';
    if (instruction.includes('phải')) return '↱';
    if (instruction.includes('Quay đầu')) return '↩';
    if (instruction.includes('vòng xuyến')) return '⟳';
    if (instruction.includes('Đã đến')) return '🏁';
    return '↑';
  };
  const quickGo = async (name: string) => {
    setDestText(name);
    try {
      const [place] = await searchPlaces(name);
      if (place) {
        setDest(place); setDestText(place.name);
        mapRef.current?.easeTo({ center: [place.location.lng, place.location.lat], zoom: 12 });
      }
    } catch { setError('Không tìm thấy ' + name); }
  };
  const swapEnds = () => {
    const o = origin, d = dest, ot = originText, dt = destText;
    setOrigin(d); setOriginText(dt);
    setDest(o); setDestText(ot);
    setRoutes([]);
  };
  const progressPct = route && progress
    ? Math.min(100, Math.max(0, (progress.along / route.distanceMeters) * 100)) : 0;

  return (
    <div className={`app theme-${theme} ${navigating ? 'navigating' : ''}`}>
      <div ref={mapEl} className="map" />

      {navigating && route && (
        <div className="nav-top">
          <div className="nav-arrow">{maneuverArrow(nextManeuver?.instructionVi)}</div>
          <div className="nav-main">
            <div className="nav-maneuver">
              <b>{nextManeuver?.instructionVi}</b>
              <span>{progress && nextManeuver ? formatDistanceVi(Math.max(0, nextManeuver.atMeters - progress.along)) : ''}</span>
            </div>
            <div className="nav-meta">
              Còn {formatDistanceVi(remainingMeters)} · {formatDurationVi(remainingSeconds)} (ước tính)
              · đến {new Date(Date.now() + remainingSeconds * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}
            </div>
            <div className="nav-progress"><i style={{ width: `${progressPct}%` }} /></div>
          </div>
        </div>
      )}

      <div className="map-tools">
        <select value={styleId} aria-label="Kiểu bản đồ" onChange={(e) => {
          setStyleId(e.target.value);
          const s = MAP_STYLES.find((x) => x.id === e.target.value);
          if (s) mapRef.current?.setStyle(s.url);
        }}>
          {MAP_STYLES.map((s) => <option key={s.id} value={s.id}>{s.labelVi}</option>)}
        </select>
        <button onClick={() => {
          const next = theme === 'dark' ? 'light' : 'dark';
          setTheme(next); localStorage.setItem('roadmate.theme', next);
        }} title="Giao diện sáng/tối">{theme === 'dark' ? '☀️' : '🌙'}</button>
        <button onClick={() => mapRef.current?.easeTo({ bearing: 0, pitch: 0 })} title="Hướng Bắc">🧭</button>
        <button className={follow ? 'on' : ''} title="Vị trí của tôi" onClick={() => {
          startGps(); setFollow(!follow);
          if (gps) mapRef.current?.easeTo({ center: [gps.pos.lng, gps.pos.lat], zoom: 15 });
        }}>◎</button>
      </div>

      {gps && (
        <div className="speedo">
          <b>{gps.speedKmh != null ? Math.round(gps.speedKmh) : '—'}</b><small>km/h (GPS)</small>
          {verifiedSpeedLimit != null && <span className="limit">{verifiedSpeedLimit}</span>}
        </div>
      )}

      {!panelOpen && !navigating && (
        <button className="panel-open" onClick={() => setPanelOpen(true)} aria-label="Mở bảng điều khiển">
          🗺️ ROAD<span>Mate</span>
        </button>
      )}
      {navigating && (
        <div className="nav-bar">
          <button onClick={() => setPanelOpen(true)} aria-label="Mở bảng điều khiển">☰</button>
          {!follow && (
            <button className="nav-recenter" onClick={() => { startGps(); setFollow(true); }}>
              ◎ Về vị trí
            </button>
          )}
          <button onClick={() => setVoiceOn(!voiceOn)} aria-label="Giọng nói">
            {voiceOn ? '🔊' : '🔇'}
          </button>
          <button className="nav-end" onClick={endNavigation}>Kết thúc</button>
        </div>
      )}
      <aside className={`panel ${panelOpen ? '' : 'hidden'} ${sheetFull ? 'sheet-full' : ''}`}>
        <button className="sheet-handle" aria-label="Mở rộng/thu gọn"
          onClick={() => setSheetFull(!sheetFull)} />
        <header>
          <div className="brand-row">
            <h1>ROAD<span>Mate</span></h1>
            <button className="icon-btn" onClick={() => setPanelOpen(false)} aria-label="Ẩn bảng điều khiển">✕</button>
          </div>
          <p>Dẫn đường Việt Nam · xe máy & ô tô</p>
          <div className="status-chips">
            <span className={gps ? 'chip-ok' : ''}>{gps ? `📍 GPS ±${Math.round(gps.accuracy)} m` : '📍 Chưa có GPS'}</span>
            <span>{CONFIG.valhallaUrl ? '🛵 Valhalla' : '⚠️ Định tuyến demo'}</span>
            <span>{user ? `👤 ${user.displayName}` : '👤 Khách'}</span>
          </div>
        </header>
        <nav className="tabs">
          {([['route', '🧭 Đường đi'], ['explore', '🏞️ Khám phá'], ['saved', '⭐ Đã lưu'], ['report', '⚠️ Báo cáo']] as const)
            .map(([id, label]) => (
              <button key={id} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
            ))}
        </nav>

        {error && <div className="notice">{error}</div>}
        {gpsError && <div className="notice warn">{gpsError}</div>}
        {busy && <div className="notice">{busy}</div>}

        {tab === 'route' && (
          <section>
            <div className="vehicle">
              <button className={vehicle === 'motorcycle' ? 'on' : ''} onClick={() => setVehicle('motorcycle')}>🛵 Xe máy</button>
              <button className={vehicle === 'car' ? 'on' : ''} onClick={() => setVehicle('car')}>🚗 Ô tô</button>
            </div>
            <SearchBox placeholder="Điểm đi (trống = vị trí của tôi)" value={originText} saved={savedPlaces}
              onText={(s) => { setOriginText(s); if (!s) setOrigin(null); }}
              onSelect={(p) => { setOrigin(p); setOriginText(p.name); }} />
            <button className="swap-btn" onClick={swapEnds} title="Đảo điểm đi/đến" aria-label="Đảo điểm đi và điểm đến">⇅</button>
            <SearchBox placeholder="Điểm đến — vd: Đà Lạt, Bến Thành…" value={destText} saved={savedPlaces}
              onText={setDestText}
              onSelect={(p) => { setDest(p); setDestText(p.name); mapRef.current?.easeTo({ center: [p.location.lng, p.location.lat], zoom: 14 }); }} />
            <div className="quick-row">
              {['Đà Lạt', 'Hà Nội', 'Đà Nẵng', 'Nha Trang', 'Cần Thơ', 'Hà Giang'].map((name) => (
                <button key={name} onClick={() => void quickGo(name)}>📍 {name}</button>
              ))}
            </div>
            <label className="check"><input type="checkbox" checked={avoidTolls} onChange={(e) => setAvoidTolls(e.target.checked)} /> Tránh trạm thu phí</label>
            <label className="check"><input type="checkbox" checked={avoidFerries} onChange={(e) => setAvoidFerries(e.target.checked)} /> Tránh phà</label>
            <button className="primary" onClick={() => void planRoute()}>Tìm đường</button>

            {route && vehicle === 'motorcycle' && !route.motorcycleProfileApplied && (
              <div className="notice warn">
                Đang dùng máy chủ định tuyến demo (chỉ có hồ sơ ô tô). Đường xe máy thật
                cần Valhalla tự host — xem docs. Kiểm tra biển cấm xe máy trên đường.
              </div>
            )}
            {routes.map((r, i) => (
              <button key={i} className={`route-card ${i === routeIdx ? 'on' : ''}`} onClick={() => setRouteIdx(i)}>
                <span className="route-time">{formatDurationVi(r.durationSeconds)}</span>
                <span className="route-dist">{formatDistanceVi(r.distanceMeters)}</span>
                {i === 0 && routes.length > 1 && <span className="route-badge">Nhanh nhất</span>}
                <small>{r.summary || (i === 0 ? 'Tuyến chính' : `Tuyến thay thế ${i}`)} · đến {new Date(Date.now() + r.durationSeconds * 1000).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })} (ước tính)</small>
              </button>
            ))}
            {route && !navigating && (
              <div className="row">
                <button className="primary" onClick={() => {
                  startGps(); setFollow(true); setNavigating(true); announced.current.clear();
                  setPanelOpen(false); setSheetFull(false);
                  if (voiceOn) speakVi(`Bắt đầu dẫn đường. ${route.maneuvers[0]?.instructionVi ?? ''}`);
                }}>▶ Bắt đầu dẫn đường</button>
                <button onClick={downloadGpx}>GPX</button>
                <button onClick={() => {
                  const trip: SavedTrip = {
                    id: `trip-${Date.now()}`, name: dest?.name || 'Chuyến đi',
                    distanceMeters: route.distanceMeters, durationSeconds: route.durationSeconds,
                    geometry: route.geometry, createdAt: new Date().toISOString(),
                  };
                  const next = [trip, ...trips]; setTrips(next); save('roadmate.trips', next); if (user) void runSync();
                }}>Lưu chuyến</button>
              </div>
            )}
            {navigating && (
              <div className="row">
                <button className="primary danger" onClick={endNavigation}>Kết thúc</button>
                <button onClick={() => setVoiceOn(!voiceOn)}>{voiceOn ? '🔊 Giọng nói' : '🔇 Tắt tiếng'}</button>
              </div>
            )}
            {route && (
              <ol className="steps">
                {route.maneuvers.slice(0, 30).map((m, i) => (
                  <li key={i}><span>{m.instructionVi}</span><small>{formatDistanceVi(m.distanceMeters)}</small></li>
                ))}
              </ol>
            )}
            <p className="fineprint">
              Chạm lên bản đồ để chọn điểm đến. Bản web không dẫn đường khi khóa màn hình —
              dùng app Android cho GPS chạy nền. Dữ liệu © OpenStreetMap contributors.
            </p>
          </section>
        )}

        {tab === 'explore' && (
          <section>
            <div className="chips">
              {POI_CATEGORIES.map((c) => (
                <button key={c.id} className={poiCat === c.id ? 'on' : ''} onClick={() => void explore(c.id)}>{c.labelVi}</button>
              ))}
            </div>
            {pois.length === 0 && <p className="fineprint">Chọn loại điểm để tìm quanh vị trí/bản đồ hiện tại (dữ liệu OpenStreetMap; nơi chưa được vẽ sẽ không hiện).</p>}
            <ul className="list">
              {pois.map((p) => (
                <li key={p.id} onClick={() => {
                  setDest(p); setDestText(p.name); setTab('route');
                  mapRef.current?.easeTo({ center: [p.location.lng, p.location.lat], zoom: 15 });
                }}>
                  <b>{p.name}</b>
                  <small>{gps ? formatDistanceVi(haversineMeters(gps.pos, p.location)) : p.address || ''}</small>
                </li>
              ))}
            </ul>
          </section>
        )}

        {tab === 'saved' && (
          <section>
            {!apiConfigured() ? (
              <p className="fineprint">Chế độ khách: dữ liệu lưu trên máy này. Cấu hình VITE_API_URL (máy chủ ROADMate) để đăng nhập và đồng bộ Web ↔ Android.</p>
            ) : user ? (
              <div className="account">
                <div><b>{user.displayName}</b><small>{user.email}</small>
                  {syncNote && <small>{syncNote}</small>}</div>
                <button onClick={() => void runSync()}>Đồng bộ</button>
                <button onClick={() => { void logout().then(() => { setUser(null); setSyncNote(''); }); }}>Đăng xuất</button>
              </div>
            ) : (
              <div className="account-form">
                <div className="vehicle">
                  <button className={authMode === 'login' ? 'on' : ''} onClick={() => setAuthMode('login')}>Đăng nhập</button>
                  <button className={authMode === 'register' ? 'on' : ''} onClick={() => setAuthMode('register')}>Đăng ký</button>
                </div>
                {authMode === 'register' && (
                  <input className="note" value={authName} placeholder="Tên hiển thị"
                    onChange={(e) => setAuthName(e.target.value)} />
                )}
                <input className="note" type="email" value={authEmail} placeholder="Email"
                  onChange={(e) => setAuthEmail(e.target.value)} />
                <input className="note" type="password" value={authPassword} placeholder="Mật khẩu (≥ 8 ký tự)"
                  onChange={(e) => setAuthPassword(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void submitAuth()} />
                <button className="primary" onClick={() => void submitAuth()}>
                  {authMode === 'login' ? 'Đăng nhập & đồng bộ' : 'Tạo tài khoản & đồng bộ'}
                </button>
                <p className="fineprint">Đăng nhập để địa điểm/chuyến đi đồng bộ giữa Web và Android. Khách vẫn dùng được mọi tính năng dẫn đường.</p>
              </div>
            )}
            {dest && (
              <button className="primary" onClick={() => {
                const next = [dest, ...savedPlaces.filter((p) => p.id !== dest.id)];
                setSavedPlaces(next); save('roadmate.saved', next);
                if (user) void runSync();
              }}>⭐ Lưu “{dest.name}”</button>
            )}
            <h3>Địa điểm đã lưu</h3>
            <ul className="list">
              {savedPlaces.map((p) => (
                <li key={p.id} onClick={() => { setDest(p); setDestText(p.name); setTab('route'); }}>
                  <b>{p.name}</b><small>{p.address || ''}</small>
                  <button className="del" title="Xóa" onClick={(e) => {
                    e.stopPropagation();
                    const next = savedPlaces.filter((x) => x.id !== p.id);
                    setSavedPlaces(next); save('roadmate.saved', next);
                    if (user) void deleteSavedPlace(p.id);
                  }}>✕</button>
                </li>
              ))}
              {savedPlaces.length === 0 && <li>Chưa có địa điểm nào.</li>}
            </ul>
            <h3>Chuyến đi đã lưu</h3>
            <ul className="list">
              {trips.map((t) => (
                <li key={t.id}><b>{t.name}</b>
                  <small>{formatDistanceVi(t.distanceMeters)} · {formatDurationVi(t.durationSeconds)} · {new Date(t.createdAt).toLocaleDateString('vi-VN')}</small>
                  <button className="del" title="Xóa" onClick={() => {
                    const next = trips.filter((x) => x.id !== t.id);
                    setTrips(next); save('roadmate.trips', next);
                    if (user) void deleteTrip(t.id);
                  }}>✕</button>
                </li>
              ))}
              {trips.length === 0 && <li>Chưa có chuyến đi nào.</li>}
            </ul>
            <p className="fineprint">Dữ liệu luôn có bản sao trên máy này; khi đăng nhập, bản trên máy chủ là bản đồng bộ giữa Web và Android.</p>
          </section>
        )}

        {tab === 'report' && (
          <section>
            <p className="fineprint">Báo cáo tại vị trí GPS (hoặc giữa bản đồ). Mọi báo cáo đều ở trạng thái <b>chưa xác minh</b> cho tới khi cộng đồng/moderator xác nhận.</p>
            <div className="chips">
              {(Object.keys(REPORT_LABELS_VI) as CommunityReport['category'][]).map((c) => (
                <button key={c} className={reportCat === c ? 'on' : ''} onClick={() => setReportCat(c)}>{REPORT_LABELS_VI[c]}</button>
              ))}
            </div>
            <input className="note" value={reportNote} placeholder="Mô tả ngắn (không bắt buộc)"
              onChange={(e) => setReportNote(e.target.value)} />
            <button className="primary" onClick={() => void submitReport()}>Gửi báo cáo</button>
            <ul className="list">
              {reports.map((r) => (
                <li key={r.id}><b>{REPORT_LABELS_VI[r.category]}</b>
                  <small>{r.description || ''} · chưa xác minh · hết hạn {new Date(r.expiresAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })}</small>
                </li>
              ))}
            </ul>
            {alerts.length > 0 && (
              <>
                <h3>Cảnh báo gần đây (từ máy chủ)</h3>
                <ul className="list">
                  {alerts.map((a) => (
                    <li key={a.id}><b>{ALERT_LABELS_VI[a.category]}{a.speedLimitKmh ? ` ${a.speedLimitKmh} km/h` : ''}</b>
                      <small>{a.verification === 'verified' ? 'Đã xác minh' : 'Chưa xác minh'} · nguồn {a.source}</small>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </aside>
    </div>
  );
}
