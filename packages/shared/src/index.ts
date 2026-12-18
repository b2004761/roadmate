// Shared domain types for ROADMate Web, Android and API.
// Vietnam-first: coordinates are WGS84, currency VND, language vi.

export interface LatLng { lat: number; lng: number }

export type VehicleType = 'motorcycle' | 'car';

export interface Place {
  id: string;
  name: string;
  address?: string;
  location: LatLng;
  category?: string;
  source: 'search' | 'saved' | 'poi' | 'gps' | 'map';
}

export interface Maneuver {
  /** Distance from route start, metres. */
  atMeters: number;
  /** Distance of this step, metres. */
  distanceMeters: number;
  instructionVi: string;
  roadName?: string;
  location: LatLng;
  type: string;
}

export interface RouteResult {
  /** GeoJSON LineString coordinates [lng, lat][]. */
  geometry: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
  maneuvers: Maneuver[];
  /** Which engine/profile really produced this route — shown to the user. */
  engine: 'valhalla' | 'osrm-demo';
  vehicle: VehicleType;
  /** True only when the engine applied a real motorcycle profile. */
  motorcycleProfileApplied: boolean;
  summary?: string;
}

export type AlertCategory =
  | 'speed_limit' | 'speed_camera' | 'traffic_sign' | 'no_overtaking'
  | 'no_entry' | 'no_turn' | 'no_stopping' | 'no_parking' | 'residential'
  | 'railway_crossing' | 'toll' | 'tunnel' | 'sharp_curve'
  | 'dangerous_intersection' | 'steep_road' | 'mountain_pass'
  | 'landslide' | 'flood' | 'pothole' | 'accident' | 'construction'
  | 'closure' | 'hazard';

export type VerificationStatus = 'verified' | 'community' | 'unverified' | 'rejected';

export interface RoadAlert {
  id: string;
  category: AlertCategory;
  location: LatLng;
  /** Direction of travel the alert applies to, degrees 0-359. Null = all directions. */
  directionDeg: number | null;
  roadName?: string;
  vehicles: VehicleType[];
  speedLimitKmh?: number;
  source: string;
  verification: VerificationStatus;
  /** 0..1 */
  confidence: number;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
}

export type ReportCategory =
  | 'accident' | 'flood' | 'landslide' | 'pothole' | 'construction'
  | 'closure' | 'damaged_sign' | 'map_error' | 'hazard';

export interface CommunityReport {
  id: string;
  category: ReportCategory;
  location: LatLng;
  description?: string;
  photoUrl?: string;
  verification: VerificationStatus;
  confirmations: number;
  rejections: number;
  createdAt: string;
  expiresAt: string;
}

/** Bounding box of Vietnam (approx., for search bounds — not a legal boundary). */
export const VIETNAM_BBOX = { west: 102.14, south: 8.18, east: 109.47, north: 23.39 };

export function isInVietnam(p: LatLng): boolean {
  return p.lng >= VIETNAM_BBOX.west && p.lng <= VIETNAM_BBOX.east
    && p.lat >= VIETNAM_BBOX.south && p.lat <= VIETNAM_BBOX.north;
}

/** Strip Vietnamese diacritics for accent-insensitive search ("da lat" ~ "Đà Lạt"). */
export function foldVietnamese(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().trim();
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

export function formatVnd(amount: number): string {
  return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);
}

export const ALERT_LABELS_VI: Record<AlertCategory, string> = {
  speed_limit: 'Giới hạn tốc độ', speed_camera: 'Camera tốc độ',
  traffic_sign: 'Biển báo', no_overtaking: 'Cấm vượt', no_entry: 'Cấm đi ngược chiều',
  no_turn: 'Cấm rẽ', no_stopping: 'Cấm dừng', no_parking: 'Cấm đỗ',
  residential: 'Khu dân cư', railway_crossing: 'Đường sắt cắt ngang',
  toll: 'Trạm thu phí', tunnel: 'Hầm', sharp_curve: 'Khúc cua gắt',
  dangerous_intersection: 'Ngã tư nguy hiểm', steep_road: 'Đường dốc',
  mountain_pass: 'Đèo', landslide: 'Sạt lở', flood: 'Ngập nước',
  pothole: 'Ổ gà', accident: 'Tai nạn', construction: 'Đang thi công',
  closure: 'Đường đóng', hazard: 'Nguy hiểm',
};

export const REPORT_LABELS_VI: Record<ReportCategory, string> = {
  accident: 'Tai nạn', flood: 'Ngập nước', landslide: 'Sạt lở', pothole: 'Ổ gà',
  construction: 'Thi công', closure: 'Đóng đường', damaged_sign: 'Biển báo hỏng',
  map_error: 'Sai bản đồ', hazard: 'Nguy hiểm khác',
};
