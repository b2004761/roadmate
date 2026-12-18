// Map style registry. Providers are configurable; defaults are free OSM-based
// vector tiles (OpenFreeMap). For production traffic, self-host PMTiles built
// from a Vietnam extract (map-data/) and point VITE_MAP_STYLE_URL at it.
// Attribution to OpenStreetMap contributors must always stay visible.
export interface MapStyleOption { id: string; labelVi: string; url: string }

export const MAP_STYLES: MapStyleOption[] = [
  { id: 'liberty', labelVi: 'Tiêu chuẩn', url: 'https://tiles.openfreemap.org/styles/liberty' },
  { id: 'positron', labelVi: 'Sáng', url: 'https://tiles.openfreemap.org/styles/positron' },
  { id: 'bright', labelVi: 'Du lịch', url: 'https://tiles.openfreemap.org/styles/bright' },
];

export const VIETNAM_CENTER = { lat: 16.2, lng: 107.8 };
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
