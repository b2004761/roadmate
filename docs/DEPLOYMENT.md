# Deployment

## Web — Cloudflare Pages (primary)
- Build command: `npm install && npm run build:web`
- Output directory: `apps/web/dist`
- Env: `VITE_BASE=/`, `VITE_API_URL`, `VITE_VALHALLA_URL`, `VITE_MAP_STYLE_URL`
- SPA fallback + caching: `apps/web/public/_redirects` and `_headers` (copied into dist).

## Web — GitHub Pages (alternative)
- Workflow `.github/workflows/pages.yml` builds with `VITE_BASE=/<repo>/`
  automatically and deploys `apps/web/dist`. Enable Pages → "GitHub Actions"
  in repo settings. No domain or repo name is hardcoded anywhere.

## API + Valhalla + PostGIS (small VPS, Docker)
```bash
bash map-data/scripts/download-vietnam.sh
JWT_SECRET=$(openssl rand -hex 32) ADMIN_KEY=$(openssl rand -hex 16) \
  docker compose up -d --build
curl localhost:8787/health
```
Put Caddy/Nginx + HTTPS in front of :8787 and :8002; set `CORS_ORIGINS` to
your web origin. Back up the `pgdata` volume; migrations live in
`database/migrations/` (applied on first DB init — use a migration runner
for later changes).

## Android
EAS profiles in `apps/android/eas.json`: development (APK + dev client),
preview (APK), production (AAB for Play). Signing keys are managed by EAS /
your keystore — never commit keys. See docs/ANDROID.md.

## Costs (low-budget by design)
Static web on free tiers; one small VPS runs API+Valhalla+PostGIS for
Vietnam-scale tiles; PMTiles on object storage. No per-request map fees.
Public demo endpoints must not carry production traffic.
