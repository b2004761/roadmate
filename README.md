# ROADMate — Dẫn đường & khám phá Việt Nam

Vietnam-first navigation, road-safety and travel platform for **motorcycles and cars**:
Web PWA + Android app sharing one API, one dataset and one navigation core.

> **Honest status (v0.4 UI upgrade, web deployed 2026-12-18):** the Web app works today (map, Vietnam
> search, routing, GPS, navigation mode with Vietnamese voice, POI explore,
> saved places/trips, GPX export, community reports, account login + sync). The API, PostGIS schema,
> Valhalla pipeline and Android background-GPS app are built/scaffolded and
> documented; production routing (true motorcycle profile), offline packages
> and account sync activate when you self-host Valhalla + the API (the public web deploy is Cloudflare Workers static assets; see docs/DEPLOYMENT.md) — see
> [docs/ROADMAP.md](docs/ROADMAP.md) for exactly what is done vs pending.
> Nothing here fabricates speed limits, cameras or road data.

## Quick start (Windows / macOS / Linux)

```bash
npm install
npm run dev:web        # http://localhost:5173
npm test               # navigation/shared unit tests
```

API (optional for guest web use):
```bash
npm run dev:api        # http://localhost:8787/health  (in-memory dev store)
# production: docker compose up -d db valhalla api
```

Android (needs a Development Build — native MapLibre + background GPS):
```bash
cd apps/android && npm install && npx expo run:android   # or EAS, see docs/ANDROID.md
```

## Repository

```
apps/web        React + TypeScript + Vite + MapLibre GL PWA
apps/android    Expo (React Native) + MapLibre RN + background GPS foreground service
apps/api        Fastify REST API (auth, saved places, reports, alerts, routing proxy)
packages/shared Domain types, Vietnam formatting, diacritics folding
packages/navigation  Geo math, alert geofencing, maneuver text, GPX (unit-tested)
packages/map-engine  Map style registry
packages/validation  Zod schemas shared by clients + API
database/       PostgreSQL/PostGIS migrations
map-data/       Vietnam OSM download + Valhalla/PMTiles pipeline
docs/           Architecture, roadmap, API, deployment, Android, offline, data sources
```

## Configuration
Copy `.env.example`. Key switches: `VITE_VALHALLA_URL` (real motorcycle
routing), `VITE_API_URL` (accounts/alerts/reports sync), `VITE_MAP_STYLE_URL`
(self-hosted tiles), `VITE_BASE` (GitHub Pages sub-path).

## Data & licences
Map/search/POI data © OpenStreetMap contributors (ODbL). Public demo
endpoints (OSRM/Nominatim/Overpass/OpenFreeMap) are for development;
self-host for production traffic — [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
ETA and GPS speed are estimates, not legal measurements.
