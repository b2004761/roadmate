# ROADMate roadmap — stage status (honest)

| Stage | Status | Notes |
|---|---|---|
| 1. Audit | ✅ Done | No pre-existing ROADMate repo existed in the workspace (checked 2026-12-18); this is a fresh foundation, nothing was redesigned away. |
| 2. Architecture | ✅ Done | Monorepo, shared contracts, DB schema, Valhalla decision — docs/ARCHITECTURE.md |
| 3. Web | ✅ v0.1 working | MapLibre map + styles, VN search (diacritics), routing + alternatives, avoid toll/ferry, GPS speed/heading/accuracy, navigation mode (maneuvers, voice vi, deviation reroute, arrival), POI explore, saved places/trips, GPX, reports, PWA shell. Build verified. |
| 4. Android | 🟡 App built, device test pending | Expo dev-build app: MapLibre map, search suggestions, **route drawing (main + alternatives), steps list, full navigation screen** (maneuver banner, remaining distance/ETA, speedometer + verified speed-limit badge, Vietnamese voice at 300 m/50 m, deviation reroute, arrival detection, alert announcements), background GPS foreground service. Logic unit-tested; typecheck passes. **Not yet run on a physical device** (no Android SDK in the build environment) — build on Windows/EAS per docs/ANDROID.md and verify lock-screen/background behaviour. |
| 5. Navigation | 🟡 Web done, engine pending host | Turn-by-turn + rerouting work on web. True motorcycle profile needs self-hosted Valhalla (`docker compose up valhalla` after downloading the extract); until then web uses labelled OSRM demo (car profile). |
| 6. Safety | 🟡 Engine + API done, data pending | Alert model, direction-aware geofencing (tested), reports + voting + expiry, admin import with provenance. No alert dataset is bundled — by design; import verified sources only. |
| 7. Offline | ⬜ Designed | Province PMTiles + Valhalla tile packages, SQLite on Android — docs/OFFLINE.md. Not claimed as working. |
| 8. Sync/accounts | ✅ v0.3 | Register/login/logout, rotating refresh, profile, saved-places + trips sync with guest-data merge on first login — Web (localStorage tokens) and Android (SecureStore tokens) both implemented; API integration-tested. Password recovery endpoint exists but needs an email sender configured to actually send. Activates when `VITE_API_URL` / `extra.apiUrl` point at the API. |
| 9. Deployment | ✅ Configs ready | GitHub Pages workflow, Cloudflare Pages headers/redirects, docker-compose (PostGIS+Valhalla+API), EAS profiles. Needs your accounts/domains to go live. |
| 10. Verification | 🟡 Partial | Unit tests (geo/alerts/formatting) + web build + API smoke test pass. Real-road validation (HCMC, Hanoi, Da Nang, Can Tho, Ha Giang, Northwest, Central Highlands, Mekong, coast) must be done on devices before claiming navigation accuracy. |

## Next steps in order
1. `bash map-data/scripts/download-vietnam.sh && docker compose up -d` → set `VITE_VALHALLA_URL`, `VITE_API_URL` → real motorcycle routing + alerts/reports sync.
2. Build Android dev client on Windows, test background GPS + lock-screen on a real phone.
3. Android explore screen; password-recovery email sender.
4. Import a verified alert dataset (provenance required) or launch community reporting first.
5. Offline province packages (PMTiles + Valhalla tiles + SQLite).
6. Self-host tiles/search; deploy web (Cloudflare Pages) + API/Valhalla (small VPS).
