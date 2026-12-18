# Deployment

## Web — Cloudflare Workers static assets (primary, live since 2026-12-18)
- Workers Builds connected to the GitHub repo (`main` branch).
- Build command: `npm install && npm run build:web`
- Deploy command: `npx wrangler deploy`
- Env: `VITE_BASE=/`, `VITE_API_URL`, `VITE_VALHALLA_URL`, `VITE_MAP_STYLE_URL`
- `wrangler.toml` points `[assets]` at `apps/web/dist` with
  `not_found_handling = "single-page-application"` for SPA fallback;
  caching headers live in `apps/web/public/_headers`.
- Do NOT add a Pages-style `apps/web/public/_redirects` SPA rule: under
  Workers it fails the deploy with an infinite-loop error (code 100324).
  This exact failure happened on 2026-12-18 and was fixed by removing it.
- Cloudflare Pages remains possible as an alternative (output directory
  `apps/web/dist`, no deploy command), but it is not the current setup.

## Web — GitHub Pages (alternative)
- Workflow `.github/workflows/pages.yml` builds with `VITE_BASE=/<repo>/`
  automatically and deploys `apps/web/dist`. Enable Pages → "GitHub Actions"
  in repo settings (until then the Pages URL renders this README via Jekyll,
  not the app — verified 2026-12-18). No domain or repo name is hardcoded anywhere.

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
