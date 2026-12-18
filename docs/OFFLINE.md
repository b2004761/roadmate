# Offline maps & navigation — design (not yet shipped)

ROADMate does **not** claim offline routing today. The web PWA caches only
its app shell; that is not offline navigation.

## Planned implementation
1. **Province packages**: for each of the 34 provinces/cities, publish a
   versioned bundle (`map_packages` table): PMTiles (map rendering) +
   Valhalla tile subset (routing) + Photon/search index subset.
   Built from the Vietnam extract with `osmium extract` per province polygon.
2. **Android**: download manager with progress/resume/retry, SHA-256 check,
   storage usage UI, SQLite (expo-sqlite) for saved places/trips/reports
   queue; MapLibre offline regions or direct PMTiles file source; Valhalla
   mobile library for on-device routing with the same costing profiles.
3. **Alerts offline**: cache alerts with timestamps; show data age in the UI;
   expire by `expires_at` even offline.
4. **Sync**: queued reports/votes/saved places upload when connectivity
   returns; conflicts resolved last-writer-wins per record with server time.
5. **Web**: Cache Storage for viewed tiles is *not* a substitute; offer
   region download only where browser storage quotas allow, labelled clearly.

Until this ships, the UI must keep saying offline navigation is unavailable
rather than implying cached tiles equal routing.
