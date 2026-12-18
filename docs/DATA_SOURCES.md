# Data sources, licences, usage policies

| Data | Source | Licence / policy | Production plan |
|---|---|---|---|
| Roads, POIs, boundaries | OpenStreetMap via Geofabrik Vietnam extract | ODbL: attribution "© OpenStreetMap contributors", share-alike for derived databases | Self-hosted tiles/routing/search from the extract |
| Vector tiles (dev default) | OpenFreeMap styles | Free; OSM attribution required | Self-host PMTiles (Planetiler) on object storage/R2 |
| Search (dev default) | Public Nominatim | Max ~1 req/s, valid UA/referrer, no bulk | Self-host Photon/Nominatim (Vietnam) |
| Routing (dev fallback) | Public OSRM demo | Demo only, car profile, no SLA | Self-host Valhalla (motorcycle + auto) |
| POIs (dev) | Public Overpass | Fair use, rate limits | Self-host Overpass or import POIs to PostGIS |
| Speed limits / cameras / signs | **None bundled** | Must be authoritative + legally usable, provenance recorded | Admin import API with `source`; OSM `maxspeed` only as community-verified |
| Community reports | ROADMate users | Moderation + voting; unverified until confirmed | Same, with reputation + spam controls |

Rules: never fabricate geographic/safety data; label unverified data in the
UI; respect tile/search/routing usage policies; keep providers configurable
via env so any of them can be replaced without code changes.
