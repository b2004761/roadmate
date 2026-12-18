// ROADMate Android — Expo Development Build (MapLibre + background GPS need
// native modules; this does NOT run in Expo Go). See docs/ANDROID.md.
// Route drawing + turn-by-turn navigation screen, sharing logic with Web.
import './src/locationTask';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import * as Location from 'expo-location';
import * as Speech from 'expo-speech';
import Constants from 'expo-constants';
import {
  MapView, Camera, ShapeSource, LineLayer, CircleLayer, UserLocation,
} from '@maplibre/maplibre-react-native';
import { startBackgroundNavigation, stopBackgroundNavigation, onBackgroundLocation } from './src/locationTask';
import {
  alertsToAnnounce, fetchAlerts, fetchRoutes, formatDistanceVi, formatDurationVi,
  haversineMeters, projectOnRoute, routeBounds, searchPlaces,
  type LatLng, type Place, type RoadAlert, type RouteResult, type VehicleType,
} from './src/lib/navigation';
import {
  apiConfigured, configureAuth, currentUser, deleteSavedPlace, deleteTrip,
  fetchTrips, loadLocalSaved, login, logout, pushTrip, register, restoreSession,
  saveLocalSaved, syncSavedPlaces, type AuthUser, type SyncedTrip,
} from './src/lib/auth';

const extra = (Constants.expoConfig?.extra ?? {}) as {
  apiUrl?: string; valhallaUrl?: string; mapStyleUrl?: string; searchUrl?: string;
};
const MAP_STYLE = extra.mapStyleUrl || 'https://tiles.openfreemap.org/styles/liberty';
const CFG = { valhallaUrl: extra.valhallaUrl || '', apiUrl: extra.apiUrl || '', searchUrl: extra.searchUrl || '' };
configureAuth(CFG.apiUrl);

interface Fix { pos: LatLng; speedKmh: number | null; heading: number | null; accuracy: number | null }

const lineGeoJson = (geometry: [number, number][]) => ({
  type: 'FeatureCollection',
  features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geometry } }],
});
const pointsGeoJson = (pts: LatLng[]) => ({
  type: 'FeatureCollection',
  features: pts.map((p) => ({
    type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
  })),
});

export default function App() {
  const [tab, setTab] = useState<'map' | 'explore' | 'trips' | 'saved' | 'profile'>('map');
  const [vehicle, setVehicle] = useState<VehicleType>('motorcycle');
  const [fix, setFix] = useState<Fix | null>(null);
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<Place[]>([]);
  const [dest, setDest] = useState<Place | null>(null);
  const [routes, setRoutes] = useState<RouteResult[]>([]);
  const [routeIdx, setRouteIdx] = useState(0);
  const [avoidTolls, setAvoidTolls] = useState(false);
  const [avoidFerries, setAvoidFerries] = useState(false);
  const [showSteps, setShowSteps] = useState(false);
  const [busy, setBusy] = useState('');
  const [status, setStatus] = useState('Bật GPS để bắt đầu');
  const [navigating, setNavigating] = useState(false);
  const [voiceOn, setVoiceOn] = useState(true);
  const [follow, setFollow] = useState(false);
  const [progress, setProgress] = useState<{ along: number; off: number } | null>(null);
  const [alerts, setAlerts] = useState<RoadAlert[]>([]);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [savedPlaces, setSavedPlaces] = useState<Place[]>([]);
  const [trips, setTrips] = useState<SyncedTrip[]>([]);
  const [syncNote, setSyncNote] = useState('');

  const cameraRef = useRef<any>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const announced = useRef<Set<string>>(new Set());
  const lastReroute = useRef(0);
  const navigatingRef = useRef(false);
  navigatingRef.current = navigating;

  const route = routes[routeIdx] ?? null;

  const applyFix = useCallback((loc: Location.LocationObject) => setFix({
    pos: { lat: loc.coords.latitude, lng: loc.coords.longitude },
    speedKmh: loc.coords.speed != null && loc.coords.speed >= 0 ? loc.coords.speed * 3.6 : null,
    heading: loc.coords.heading != null && loc.coords.heading >= 0 ? loc.coords.heading : null,
    accuracy: loc.coords.accuracy,
  }), []);

  useEffect(() => {
    let sub: Location.LocationSubscription | undefined;
    (async () => {
      const { status: perm } = await Location.requestForegroundPermissionsAsync();
      if (perm !== 'granted') { setStatus('Chưa cấp quyền vị trí'); return; }
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 5, timeInterval: 1000 },
        applyFix,
      );
      setStatus('GPS đang hoạt động');
    })();
    const off = onBackgroundLocation(applyFix);
    return () => { sub?.remove(); off(); };
  }, [applyFix]);

  const runSync = useCallback(async () => {
    try {
      const places = await syncSavedPlaces(await loadLocalSaved());
      setSavedPlaces(places);
      setTrips(await fetchTrips());
      setSyncNote('Đã đồng bộ với máy chủ ✓');
    } catch { setSyncNote('Chưa đồng bộ được — dữ liệu vẫn lưu trên máy này'); }
  }, []);

  useEffect(() => {
    void loadLocalSaved().then(setSavedPlaces);
    if (apiConfigured()) {
      void restoreSession().then((u) => { setUser(u); if (u) void runSync(); });
    }
  }, [runSync]);

  const submitAuth = async () => {
    try {
      const u = authMode === 'login'
        ? await login(authEmail.trim(), authPassword)
        : await register(authEmail.trim(), authPassword, authName.trim() || authEmail.split('@')[0]);
      setUser(u);
      setAuthPassword('');
      setStatus(`Xin chào ${u.displayName}`);
      await runSync();
    } catch (e) { setStatus(e instanceof Error ? e.message : 'Không đăng nhập được'); }
  };

  const speak = useCallback((text: string) => {
    if (!voiceOn) return;
    Speech.stop();
    Speech.speak(text, { language: 'vi-VN', rate: 1.0 });
  }, [voiceOn]);

  const planRoute = useCallback(async (from: LatLng, to: Place, keepNav = false) => {
    setBusy('Đang tìm đường…');
    try {
      const found = await fetchRoutes(from, to.location, { vehicle, avoidTolls, avoidFerries }, CFG);
      setRoutes(found);
      setRouteIdx(0);
      setProgress(null);
      const b = routeBounds(found[0].geometry);
      cameraRef.current?.fitBounds(b.ne, b.sw, [90, 50, 220, 50], 800);
      setStatus(keepNav ? 'Đã tìm lại tuyến' : `${formatDistanceVi(found[0].distanceMeters)} · ${formatDurationVi(found[0].durationSeconds)} (ước tính)`);
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'Không tìm được đường');
    } finally { setBusy(''); }
  }, [vehicle, avoidTolls, avoidFerries]);

  const onQueryChange = (text: string) => {
    setQuery(text);
    if (searchTimer.current) clearTimeout(searchTimer.current);
    if (text.trim().length < 2) { setSuggestions([]); return; }
    searchTimer.current = setTimeout(async () => {
      try { setSuggestions(await searchPlaces(text, CFG)); }
      catch { setSuggestions([]); }
    }, 450);
  };

  const chooseDest = async (place: Place) => {
    setDest(place);
    setQuery(place.name);
    setSuggestions([]);
    if (fix) await planRoute(fix.pos, place);
    else {
      setStatus('Cần GPS để tìm đường từ vị trí của bạn');
      cameraRef.current?.setCamera({ centerCoordinate: [place.location.lng, place.location.lat], zoomLevel: 14 });
    }
  };

  const onMapPress = async (e: any) => {
    if (navigatingRef.current) return;
    const [lng, lat] = e.geometry.coordinates as [number, number];
    let name = 'Điểm trên bản đồ';
    try {
      const [rev] = await Location.reverseGeocodeAsync({ latitude: lat, longitude: lng });
      if (rev) name = [rev.name, rev.street, rev.city].filter(Boolean).join(', ') || name;
    } catch { /* keep generic name */ }
    await chooseDest({ id: `map-${Date.now()}`, name, location: { lat, lng } });
  };

  // Follow camera while navigating (or when follow is toggled on).
  useEffect(() => {
    if (!fix || !(navigating || follow)) return;
    cameraRef.current?.setCamera({
      centerCoordinate: [fix.pos.lng, fix.pos.lat],
      zoomLevel: navigating ? 16.5 : 15,
      heading: navigating && fix.heading != null ? fix.heading : undefined,
      pitch: navigating ? 45 : 0,
      animationDuration: 700,
    });
  }, [fix, navigating, follow]);

  // Alerts around GPS (only when a ROADMate API is configured — never invented).
  useEffect(() => {
    if (!fix || !CFG.apiUrl) return;
    const t = setTimeout(() => { void fetchAlerts(fix.pos, vehicle, CFG).then(setAlerts); }, 800);
    return () => clearTimeout(t);
  }, [fix?.pos.lat, fix?.pos.lng, vehicle]); // eslint-disable-line react-hooks/exhaustive-deps

  // Navigation progress: next maneuver voice, deviation reroute, arrival, alerts.
  useEffect(() => {
    if (!navigating || !fix || !route || !dest) return;
    const proj = projectOnRoute(fix.pos, route.geometry);
    setProgress({ along: proj.alongMeters, off: proj.offMeters });
    const remaining = route.distanceMeters - proj.alongMeters;
    if (remaining < 40 || haversineMeters(fix.pos, dest.location) < 35) {
      setNavigating(false);
      setFollow(false);
      void stopBackgroundNavigation();
      speak('Đã đến nơi');
      setStatus('Đã đến nơi 🎉');
      return;
    }
    if (proj.offMeters > 60 && Date.now() - lastReroute.current > 15000) {
      lastReroute.current = Date.now();
      speak('Đang tìm lại tuyến');
      void planRoute(fix.pos, dest, true);
    }
    const next = route.maneuvers.find((m) => m.atMeters > proj.alongMeters + 15);
    if (next) {
      const dist = next.atMeters - proj.alongMeters;
      const k300 = `${next.atMeters}-300`, k50 = `${next.atMeters}-50`;
      if (dist < 320 && dist > 120 && !announced.current.has(k300)) {
        announced.current.add(k300);
        speak(`Sau ${formatDistanceVi(dist)}, ${next.instructionVi}`);
      } else if (dist <= 70 && !announced.current.has(k50)) {
        announced.current.add(k50);
        speak(next.instructionVi);
      }
    }
    for (const { alert, distanceMeters } of alertsToAnnounce(fix.pos, fix.heading, vehicle, alerts, announced.current)) {
      announced.current.add(alert.id);
      const label = alert.category === 'speed_limit' && alert.speedLimitKmh
        ? `Giới hạn tốc độ ${alert.speedLimitKmh} ki lô mét giờ`
        : `Cảnh báo ${alert.category}`;
      speak(`Sau ${formatDistanceVi(distanceMeters)}, ${label}${alert.verification !== 'verified' ? ' (chưa xác minh)' : ''}`);
    }
  }, [fix, navigating, route, dest, alerts, vehicle, planRoute, speak]);

  const nextManeuver = useMemo(() => {
    if (!route) return null;
    if (!progress) return route.maneuvers[1] ?? route.maneuvers[0] ?? null;
    return route.maneuvers.find((m) => m.atMeters > progress.along + 15) ?? route.maneuvers.at(-1) ?? null;
  }, [route, progress]);

  const remainingMeters = route
    ? Math.max(0, route.distanceMeters - (progress?.along ?? 0)) : 0;
  const remainingSeconds = route && route.distanceMeters > 0
    ? route.durationSeconds * (remainingMeters / route.distanceMeters) : 0;
  const eta = new Date(Date.now() + remainingSeconds * 1000)
    .toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  const verifiedSpeedLimit = useMemo(() => {
    if (!fix) return null;
    const near = alerts.filter((a) => a.category === 'speed_limit' && a.verification === 'verified'
      && a.speedLimitKmh && haversineMeters(fix.pos, a.location) < 400);
    return near[0]?.speedLimitKmh ?? null;
  }, [alerts, fix]);

  const toggleNavigation = async () => {
    if (navigating) {
      await stopBackgroundNavigation();
      setNavigating(false);
      setFollow(false);
      setStatus('Đã kết thúc dẫn đường');
      return;
    }
    if (!route || !dest) { setStatus('Hãy tìm đường trước khi dẫn đường'); return; }
    const ok = await startBackgroundNavigation();
    if (!ok) { setStatus('Cần cấp quyền vị trí "Luôn cho phép" để dẫn đường khi tắt màn hình'); return; }
    announced.current.clear();
    setProgress(null);
    setNavigating(true);
    setFollow(true);
    speak(`Bắt đầu dẫn đường đến ${dest.name}. ${route.maneuvers[0]?.instructionVi ?? ''}`);
    setStatus('Đang dẫn đường (GPS chạy nền)');
  };

  return (
    <View style={styles.root}>
      <StatusBar style="light" />
      <MapView style={styles.map} mapStyle={MAP_STYLE} compassEnabled attributionEnabled onPress={onMapPress}>
        <Camera ref={cameraRef} defaultSettings={{ centerCoordinate: [107.8, 16.2], zoomLevel: 5.6 }} />
        <UserLocation visible showsUserHeadingIndicator />
        {routes.filter((_, i) => i !== routeIdx).map((r, i) => (
          <ShapeSource key={`alt-${i}`} id={`route-alt-${i}`} shape={lineGeoJson(r.geometry) as any}>
            <LineLayer id={`route-alt-line-${i}`}
              style={{ lineColor: '#64748b', lineWidth: 5, lineOpacity: 0.75, lineCap: 'round', lineJoin: 'round' }} />
          </ShapeSource>
        ))}
        {route && (
          <ShapeSource id="route" shape={lineGeoJson(route.geometry) as any}>
            <LineLayer id="route-line"
              style={{ lineColor: '#22c55e', lineWidth: 7, lineCap: 'round', lineJoin: 'round' }} />
          </ShapeSource>
        )}
        {dest && (
          <ShapeSource id="dest" shape={pointsGeoJson([dest.location]) as any}>
            <CircleLayer id="dest-dot"
              style={{ circleRadius: 10, circleColor: '#ef4444', circleStrokeColor: '#ffffff', circleStrokeWidth: 3 }} />
          </ShapeSource>
        )}
        {alerts.length > 0 && (
          <ShapeSource id="alerts" shape={pointsGeoJson(alerts.map((a) => a.location)) as any}>
            <CircleLayer id="alerts-dot"
              style={{ circleRadius: 8, circleColor: '#f59e0b', circleStrokeColor: '#ffffff', circleStrokeWidth: 2 }} />
          </ShapeSource>
        )}
      </MapView>

      {navigating && route ? (
        <View style={styles.navBanner}>
          <Text style={styles.navInstruction}>{nextManeuver?.instructionVi ?? 'Đi tiếp'}</Text>
          <Text style={styles.navDistance}>
            {progress && nextManeuver
              ? formatDistanceVi(Math.max(0, nextManeuver.atMeters - progress.along)) : ''}
          </Text>
          <Text style={styles.navMeta}>
            Còn {formatDistanceVi(remainingMeters)} · {formatDurationVi(remainingSeconds)} (ước tính) · đến {eta}
          </Text>
        </View>
      ) : (
        <View style={styles.searchCard}>
          <Text style={styles.brand}>ROAD<Text style={styles.brandAccent}>Mate</Text></Text>
          <TextInput style={styles.input} value={query} onChangeText={onQueryChange}
            placeholder="Đi đâu? vd: Đà Lạt, Bến Thành…" placeholderTextColor="#94a3b8"
            returnKeyType="search"
            onSubmitEditing={() => suggestions[0] && void chooseDest(suggestions[0])} />
          {suggestions.length > 0 && (
            <ScrollView style={styles.suggestions} keyboardShouldPersistTaps="handled">
              {suggestions.map((p) => (
                <Pressable key={p.id} style={styles.suggestion} onPress={() => void chooseDest(p)}>
                  <Text style={styles.suggestionName}>{p.name}</Text>
                  {!!p.address && <Text style={styles.suggestionAddr} numberOfLines={1}>{p.address}</Text>}
                </Pressable>
              ))}
            </ScrollView>
          )}
          <View style={styles.row}>
            <Pressable style={[styles.chip, vehicle === 'motorcycle' && styles.chipOn]}
              onPress={() => setVehicle('motorcycle')}><Text style={styles.chipText}>🛵 Xe máy</Text></Pressable>
            <Pressable style={[styles.chip, vehicle === 'car' && styles.chipOn]}
              onPress={() => setVehicle('car')}><Text style={styles.chipText}>🚗 Ô tô</Text></Pressable>
            <Pressable style={[styles.chip, avoidTolls && styles.chipOn]}
              onPress={() => setAvoidTolls(!avoidTolls)}><Text style={styles.chipText}>Tránh phí</Text></Pressable>
            <Pressable style={[styles.chip, avoidFerries && styles.chipOn]}
              onPress={() => setAvoidFerries(!avoidFerries)}><Text style={styles.chipText}>Tránh phà</Text></Pressable>
          </View>
          {route && vehicle === 'motorcycle' && !route.motorcycleProfileApplied && (
            <Text style={styles.warn}>
              ⚠️ Máy chủ demo chỉ có hồ sơ ô tô. Đường xe máy thật cần Valhalla tự host — kiểm tra biển cấm xe máy.
            </Text>
          )}
          {routes.length > 0 && (
            <View style={styles.row}>
              {routes.map((r, i) => (
                <Pressable key={i} style={[styles.routeChip, i === routeIdx && styles.chipOn]}
                  onPress={() => {
                    setRouteIdx(i);
                    const b = routeBounds(r.geometry);
                    cameraRef.current?.fitBounds(b.ne, b.sw, [90, 50, 220, 50], 600);
                  }}>
                  <Text style={styles.chipText}>{formatDurationVi(r.durationSeconds)}</Text>
                  <Text style={styles.routeChipSub}>{formatDistanceVi(r.distanceMeters)}</Text>
                </Pressable>
              ))}
              <Pressable style={styles.chip} onPress={() => setShowSteps(!showSteps)}>
                <Text style={styles.chipText}>{showSteps ? 'Ẩn bước' : 'Các bước'}</Text>
              </Pressable>
            </View>
          )}
          {showSteps && route && (
            <ScrollView style={styles.steps}>
              {route.maneuvers.slice(0, 40).map((m, i) => (
                <View key={i} style={styles.stepRow}>
                  <Text style={styles.stepText}>{m.instructionVi}</Text>
                  <Text style={styles.stepDist}>{formatDistanceVi(m.distanceMeters)}</Text>
                </View>
              ))}
            </ScrollView>
          )}
          <View style={styles.statusRow}>
            {!!busy && <ActivityIndicator color="#22c55e" size="small" />}
            <Text style={styles.status}>{busy || status}</Text>
          </View>
        </View>
      )}

      {fix && (
        <View style={styles.speedo}>
          {verifiedSpeedLimit != null && (
            <View style={styles.limitBadge}><Text style={styles.limitText}>{verifiedSpeedLimit}</Text></View>
          )}
          <Text style={styles.speed}>{fix.speedKmh != null ? Math.round(fix.speedKmh) : '—'}</Text>
          <Text style={styles.speedUnit}>km/h GPS</Text>
        </View>
      )}

      <Pressable style={[styles.locateBtn, follow && styles.locateBtnOn]}
        onPress={() => {
          setFollow(!follow);
          if (fix) cameraRef.current?.setCamera({ centerCoordinate: [fix.pos.lng, fix.pos.lat], zoomLevel: 15 });
        }}>
        <Text style={styles.locateText}>◎</Text>
      </Pressable>

      <View style={styles.bottomBar}>
        {navigating && (
          <Pressable style={styles.voiceBtn} onPress={() => setVoiceOn(!voiceOn)}>
            <Text style={styles.voiceText}>{voiceOn ? '🔊' : '🔇'}</Text>
          </Pressable>
        )}
        {route && dest && !navigating && (
          <Pressable style={styles.voiceBtn} onPress={() => {
            const trip = {
              name: dest.name, distanceMeters: route.distanceMeters,
              durationSeconds: route.durationSeconds, geometry: route.geometry,
            };
            if (user) {
              void pushTrip(trip, vehicle).then(runSync);
              setStatus('Đã lưu chuyến đi (đồng bộ)');
            } else setStatus('Đăng nhập để lưu & đồng bộ chuyến đi');
          }}>
            <Text style={styles.voiceText}>🧳</Text>
          </Pressable>
        )}
        <Pressable
          style={[styles.navBtn, navigating && styles.navBtnStop, !route && !navigating && styles.navBtnDisabled]}
          onPress={() => void toggleNavigation()}>
          <Text style={styles.navBtnText}>
            {navigating ? 'Kết thúc dẫn đường' : route ? '▶ Bắt đầu dẫn đường' : 'Tìm điểm đến để dẫn đường'}
          </Text>
        </Pressable>
      </View>

      <View style={styles.tabs}>
        {([['map', '🗺️ Bản đồ'], ['explore', '🏞️ Khám phá'], ['trips', '🧳 Chuyến đi'],
          ['saved', '⭐ Đã lưu'], ['profile', '👤 Hồ sơ']] as const).map(([id, label]) => (
          <Pressable key={id} style={styles.tab} onPress={() => setTab(id)}>
            <Text style={[styles.tabText, tab === id && styles.tabTextOn]}>{label}</Text>
          </Pressable>
        ))}
      </View>
      {tab !== 'map' && !navigating && (
        <View style={styles.panel}>
          <ScrollView keyboardShouldPersistTaps="handled">
            {tab === 'explore' && (
              <Text style={styles.sheetText}>Khám phá: điểm đến, đèo, thác, cắm trại quanh bạn (dữ liệu OSM) — sắp có trên Android, hiện dùng bản Web.</Text>
            )}
            {tab === 'profile' && (!apiConfigured() ? (
              <Text style={styles.sheetText}>Chế độ khách: dữ liệu lưu trên máy này. Cấu hình extra.apiUrl (máy chủ ROADMate) để đăng nhập và đồng bộ Web ↔ Android.</Text>
            ) : user ? (
              <View>
                <Text style={styles.panelTitle}>{user.displayName}</Text>
                <Text style={styles.sheetText}>{user.email}</Text>
                {!!syncNote && <Text style={styles.sheetText}>{syncNote}</Text>}
                <View style={styles.row}>
                  <Pressable style={styles.chip} onPress={() => void runSync()}>
                    <Text style={styles.chipText}>Đồng bộ</Text></Pressable>
                  <Pressable style={styles.chip} onPress={() => {
                    void logout().then(() => { setUser(null); setSyncNote(''); setTrips([]); });
                  }}><Text style={styles.chipText}>Đăng xuất</Text></Pressable>
                </View>
              </View>
            ) : (
              <View>
                <Text style={styles.panelTitle}>Tài khoản ROADMate</Text>
                <View style={styles.row}>
                  <Pressable style={[styles.chip, authMode === 'login' && styles.chipOn]}
                    onPress={() => setAuthMode('login')}><Text style={styles.chipText}>Đăng nhập</Text></Pressable>
                  <Pressable style={[styles.chip, authMode === 'register' && styles.chipOn]}
                    onPress={() => setAuthMode('register')}><Text style={styles.chipText}>Đăng ký</Text></Pressable>
                </View>
                {authMode === 'register' && (
                  <TextInput style={[styles.input, styles.authInput]} value={authName}
                    onChangeText={setAuthName} placeholder="Tên hiển thị" placeholderTextColor="#94a3b8" />
                )}
                <TextInput style={[styles.input, styles.authInput]} value={authEmail}
                  onChangeText={setAuthEmail} placeholder="Email" placeholderTextColor="#94a3b8"
                  autoCapitalize="none" keyboardType="email-address" />
                <TextInput style={[styles.input, styles.authInput]} value={authPassword}
                  onChangeText={setAuthPassword} placeholder="Mật khẩu (≥ 8 ký tự)"
                  placeholderTextColor="#94a3b8" secureTextEntry />
                <Pressable style={[styles.navBtn, styles.authBtn]} onPress={() => void submitAuth()}>
                  <Text style={styles.navBtnText}>
                    {authMode === 'login' ? 'Đăng nhập & đồng bộ' : 'Tạo tài khoản & đồng bộ'}
                  </Text>
                </Pressable>
                <Text style={styles.sheetText}>Khách vẫn dùng được mọi tính năng dẫn đường.</Text>
              </View>
            ))}
            {tab === 'saved' && (
              <View>
                <Text style={styles.panelTitle}>Địa điểm đã lưu</Text>
                {dest && (
                  <Pressable style={[styles.navBtn, styles.authBtn]} onPress={() => {
                    const next = [dest, ...savedPlaces.filter((x) => x.id !== dest.id)];
                    setSavedPlaces(next);
                    void saveLocalSaved(next).then(() => { if (user) void runSync(); });
                  }}><Text style={styles.navBtnText}>⭐ Lưu “{dest.name}”</Text></Pressable>
                )}
                {savedPlaces.length === 0 && (
                  <Text style={styles.sheetText}>Chưa có địa điểm nào. Tìm điểm đến rồi bấm Lưu.</Text>
                )}
                {savedPlaces.map((p) => (
                  <View key={p.id} style={styles.listRow}>
                    <Pressable style={{ flex: 1 }} onPress={() => { setTab('map'); void chooseDest(p); }}>
                      <Text style={styles.suggestionName}>{p.name}</Text>
                      {!!p.address && <Text style={styles.suggestionAddr} numberOfLines={1}>{p.address}</Text>}
                    </Pressable>
                    <Pressable onPress={() => {
                      const next = savedPlaces.filter((x) => x.id !== p.id);
                      setSavedPlaces(next);
                      void saveLocalSaved(next);
                      if (user) void deleteSavedPlace(p.id);
                    }}><Text style={styles.delText}>✕</Text></Pressable>
                  </View>
                ))}
              </View>
            )}
            {tab === 'trips' && (
              <View>
                <Text style={styles.panelTitle}>Chuyến đi đã lưu</Text>
                {!user && <Text style={styles.sheetText}>Đăng nhập để xem chuyến đi đã đồng bộ từ Web/Android.</Text>}
                {user && trips.length === 0 && (
                  <Text style={styles.sheetText}>Chưa có chuyến đi nào. Tìm đường rồi bấm nút 🧳 để lưu.</Text>
                )}
                {trips.map((t) => (
                  <View key={t.id} style={styles.listRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.suggestionName}>{t.name}</Text>
                      <Text style={styles.suggestionAddr}>
                        {formatDistanceVi(t.distanceMeters)} · {formatDurationVi(t.durationSeconds)}
                        {' · '}{new Date(t.createdAt).toLocaleDateString('vi-VN')}
                      </Text>
                    </View>
                    <Pressable onPress={() => {
                      setTrips(trips.filter((x) => x.id !== t.id));
                      void deleteTrip(t.id);
                    }}><Text style={styles.delText}>✕</Text></Pressable>
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#0b1220' },
  map: { flex: 1 },
  searchCard: {
    position: 'absolute', top: 44, left: 12, right: 12, backgroundColor: 'rgba(11,18,32,0.94)',
    borderRadius: 18, padding: 14, borderWidth: 1, borderColor: '#1e293b',
  },
  brand: { color: '#fff', fontSize: 22, fontWeight: '800', marginBottom: 8 },
  brandAccent: { color: '#22c55e' },
  input: {
    backgroundColor: '#0f1a30', color: '#fff', borderRadius: 12, padding: 13,
    fontSize: 16, borderWidth: 1, borderColor: '#243453', minHeight: 50,
  },
  suggestions: { maxHeight: 240, marginTop: 6 },
  suggestion: { paddingVertical: 10, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: '#1e293b' },
  suggestionName: { color: '#fff', fontSize: 15, fontWeight: '600' },
  suggestionAddr: { color: '#94a3b8', fontSize: 12, marginTop: 2 },
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  chip: {
    flex: 1, backgroundColor: '#16213a', borderRadius: 12, padding: 10,
    alignItems: 'center', minHeight: 48, justifyContent: 'center',
  },
  chipOn: { backgroundColor: '#14532d', borderWidth: 1, borderColor: '#22c55e' },
  chipText: { color: '#fff', fontWeight: '600', fontSize: 13 },
  routeChip: {
    flex: 1, backgroundColor: '#0f1a30', borderRadius: 12, padding: 8,
    alignItems: 'center', minHeight: 48, justifyContent: 'center',
    borderWidth: 1, borderColor: '#243453',
  },
  routeChipSub: { color: '#94a3b8', fontSize: 11 },
  warn: { color: '#fde68a', fontSize: 12, marginTop: 8, lineHeight: 17 },
  steps: { maxHeight: 220, marginTop: 10 },
  stepRow: {
    flexDirection: 'row', justifyContent: 'space-between', gap: 10,
    paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: '#1e293b',
  },
  stepText: { color: '#e2e8f0', fontSize: 14, flex: 1 },
  stepDist: { color: '#94a3b8', fontSize: 13 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  status: { color: '#94a3b8', fontSize: 13, flex: 1 },
  navBanner: {
    position: 'absolute', top: 44, left: 12, right: 12, backgroundColor: 'rgba(6,40,22,0.96)',
    borderRadius: 18, padding: 16, borderWidth: 1, borderColor: '#22c55e', alignItems: 'center',
  },
  navInstruction: { color: '#fff', fontSize: 24, fontWeight: '800', textAlign: 'center' },
  navDistance: { color: '#86efac', fontSize: 18, fontWeight: '700', marginTop: 2 },
  navMeta: { color: '#bbf7d0', fontSize: 13, marginTop: 4, textAlign: 'center' },
  speedo: {
    position: 'absolute', right: 14, bottom: 170, width: 84, height: 84, borderRadius: 42,
    backgroundColor: 'rgba(11,18,32,0.92)', borderWidth: 2, borderColor: '#243453',
    alignItems: 'center', justifyContent: 'center',
  },
  speed: { color: '#fff', fontSize: 30, fontWeight: '800', lineHeight: 32 },
  speedUnit: { color: '#94a3b8', fontSize: 10 },
  limitBadge: {
    position: 'absolute', top: -10, left: -10, width: 36, height: 36, borderRadius: 18,
    backgroundColor: '#fff', borderWidth: 4, borderColor: '#dc2626',
    alignItems: 'center', justifyContent: 'center',
  },
  limitText: { color: '#111', fontWeight: '800', fontSize: 13 },
  locateBtn: {
    position: 'absolute', right: 14, bottom: 266, width: 52, height: 52, borderRadius: 26,
    backgroundColor: 'rgba(11,18,32,0.92)', borderWidth: 1, borderColor: '#243453',
    alignItems: 'center', justifyContent: 'center',
  },
  locateBtnOn: { borderColor: '#22c55e' },
  locateText: { color: '#fff', fontSize: 24 },
  bottomBar: {
    position: 'absolute', left: 12, right: 12, bottom: 84,
    flexDirection: 'row', gap: 8, alignItems: 'stretch',
  },
  voiceBtn: {
    width: 56, backgroundColor: 'rgba(11,18,32,0.92)', borderRadius: 16,
    borderWidth: 1, borderColor: '#243453', alignItems: 'center', justifyContent: 'center',
  },
  voiceText: { fontSize: 22 },
  navBtn: {
    flex: 1, backgroundColor: '#22c55e', borderRadius: 16, padding: 16,
    alignItems: 'center', justifyContent: 'center', minHeight: 56,
  },
  navBtnStop: { backgroundColor: '#ef4444' },
  navBtnDisabled: { backgroundColor: '#334155' },
  navBtnText: { color: '#04150a', fontSize: 17, fontWeight: '800' },
  tabs: {
    position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row',
    backgroundColor: 'rgba(11,18,32,0.97)', paddingVertical: 10, paddingBottom: 18,
    borderTopWidth: 1, borderTopColor: '#1e293b',
  },
  tab: { flex: 1, alignItems: 'center', minHeight: 44, justifyContent: 'center' },
  tabText: { color: '#94a3b8', fontSize: 12 },
  tabTextOn: { color: '#22c55e', fontWeight: '700' },
  sheet: {
    position: 'absolute', left: 12, right: 12, bottom: 160, backgroundColor: 'rgba(11,18,32,0.94)',
    borderRadius: 16, padding: 16, borderWidth: 1, borderColor: '#1e293b',
  },
  panel: {
    position: 'absolute', left: 12, right: 12, bottom: 160, maxHeight: '58%',
    backgroundColor: 'rgba(11,18,32,0.96)', borderRadius: 18, padding: 16,
    borderWidth: 1, borderColor: '#1e293b',
  },
  panelTitle: { color: '#fff', fontSize: 19, fontWeight: '800', marginBottom: 8 },
  authInput: { marginTop: 10 },
  authBtn: { marginTop: 12, marginBottom: 8 },
  listRow: {
    flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10,
    borderBottomWidth: 1, borderBottomColor: '#1e293b',
  },
  delText: { color: '#94a3b8', fontSize: 17, padding: 8 },
  sheetText: { color: '#e2e8f0', fontSize: 15, lineHeight: 22 },
});
