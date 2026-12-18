# Vietnam map-data pipeline

Primary dataset: **OpenStreetMap** (ODbL — attribution required, share-alike for derived databases).

## 1. Download extract
```bash
bash map-data/scripts/download-vietnam.sh   # Geofabrik vietnam-latest.osm.pbf
```

## 2. Routing tiles (Valhalla — chosen engine)
Valhalla was selected over OSRM/GraphHopper because it has a **native
motorcycle costing model** (respects `motorcycle=no`, one-ways, surface,
living streets), auto costing with toll/ferry penalties, map matching,
isochrones, and **offline-capable tile sets** that can ship per-region to
Android. OSRM is kept only as a labelled development fallback in the web app.

```bash
docker compose up -d valhalla   # builds tiles from map-data/data/*.osm.pbf
curl localhost:8002/status
```
Costing knobs used by ROADMate clients: `costing: motorcycle|auto`,
`use_tolls`, `use_ferry`, motorcycle `use_trails`, `use_living_streets`.
Vehicle restrictions (height/weight) are honoured only where OSM tags exist —
never assume a restriction is present in the data.

## 3. Vector tiles (PMTiles, self-hosted)
Generate a Vietnam PMTiles archive with Planetiler (OpenMapTiles schema),
host it on object storage / Cloudflare R2, serve a MapLibre style JSON that
points at it, and set `VITE_MAP_STYLE_URL`. Province-sized extracts
(`osmium extract` with a province polygon) become the offline packages.
Until then the web app defaults to OpenFreeMap styles (free, OSM-based).

## 4. Search
Self-host Photon or Nominatim with the Vietnam extract for production;
public Nominatim is development-only (1 req/s policy, Vietnam-bounded queries).

## 5. POI / alerts import
- POIs: Overpass/OSM tags (`amenity=fuel`, `shop=motorcycle`, …) — real mapped data only.
- Speed limits/cameras/signs: import **only** from authoritative, legally
  usable sources with provenance recorded in `road_alerts.source`.
  OSM `maxspeed` tags may be imported as `verification='community'`, never
  silently upgraded to verified. Never fabricate cameras or limits.

## Updates
Re-download the extract and rebuild tiles on a schedule (daily/weekly).
Keep `map_packages.version` in step so clients can update offline regions.
Administrative boundaries: keep historical rows (`valid_from/valid_to`) when
province/district boundaries change instead of overwriting.
