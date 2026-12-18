# ROADMate architecture

## Decisions (and why)
| Area | Choice | Reason |
|---|---|---|
| Routing | **Valhalla** (self-hosted, Vietnam tiles) | Native `motorcycle` costing (respects motorcycle bans, one-ways, surface, living streets) + `auto` costing, toll/ferry penalties, map matching, offline tile sets for Android. OSRM = labelled dev fallback only (no motorcycle profile on the public demo). GraphHopper viable but weaker offline/motorcycle story. |
| Map rendering | MapLibre GL (web) / MapLibre RN (Android) | Open-source vector tiles, same styles both platforms, no per-load fees. |
| Tiles | OpenFreeMap now → self-hosted **PMTiles** (Planetiler, Vietnam extract) | Free start, cheap object-storage hosting later, province extracts double as offline packages. |
| Search | Nominatim now → self-hosted Photon/Nominatim (Vietnam) | Diacritics-insensitive Vietnamese search, address structure. |
| Android | Expo Development Build + Kotlin-capable native modules | Background GPS via expo-location foreground service; MapLibre RN needs a dev build (not Expo Go). |
| Backend | Fastify + PostgreSQL/PostGIS | Geospatial queries (`ST_DWithin`) for alerts/reports; JWT access + rotating refresh tokens; bcrypt password hashing. Redis only when rate-limit/cache load justifies it (compose profile included). |
| Web hosting | Cloudflare Workers static assets (primary, live 2026-12-18) / GitHub Pages (alternative) | Same build; `VITE_BASE` switches base path. Workers SPA fallback is in `wrangler.toml` — no Pages-style `_redirects` (it breaks the Workers deploy). API on a small VPS next to Valhalla. |

## Data flow
```
OSM Vietnam extract ──► Valhalla tiles ──► /v1/route (API proxy) ──► Web/Android
        │                      ▲
        ├──► PMTiles ──► MapLibre styles        alerts/reports/saved ──► PostGIS
        └──► Photon/Nominatim search
Community reports ──► unverified ──► votes/moderation ──► community/verified alerts
```

## Safety/data rules (enforced in code)
- Alerts carry source, verification, confidence, direction, vehicle types, expiry.
- Announcement logic (`packages/navigation`) is direction-aware, ahead-only,
  deduplicated, vehicle-filtered, expiry-aware — unit-tested.
- Reports are never auto-verified; ≥3 confirmations (and >2× rejections)
  promotes to `community`; speed limits/cameras enter only via admin import
  with provenance.
- No precise location-history storage; only user-submitted points.
- Demo routing is labelled in the UI; motorcycle profile is claimed only when
  Valhalla actually applied it (`motorcycleProfileApplied`).

## Vietnam specifics
34 provinces/cities coverage target via the national extract; search bounded
to VN with diacritics folding for local data; vi-VN voice (Web Speech /
expo-speech); VND/date/distance formatting in `packages/shared`; admin areas
keep historical validity ranges for boundary changes.
