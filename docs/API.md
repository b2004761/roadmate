# ROADMate API v1

Base: `http://localhost:8787` (dev). JSON. Auth: `Authorization: Bearer <accessToken>` (15 min) + rotating refresh token (30 days).

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | – | Status, store mode (`postgres`/`memory-dev`), Valhalla configured? |
| POST | `/v1/auth/register` | – | `{email,password,displayName}` → tokens + user |
| POST | `/v1/auth/login` | – | `{email,password}` → tokens + user |
| POST | `/v1/auth/refresh` | – | `{refreshToken}` → rotated tokens (old token invalidated) |
| GET | `/v1/auth/me` | ✔ | Current profile |
| PATCH | `/v1/auth/me` | ✔ | `{displayName}` |
| POST | `/v1/auth/logout` | – | `{refreshToken}` → revokes that refresh token |
| POST | `/v1/auth/forgot-password` | – | Generic response; sends only when an email sender is configured |
| GET/POST/DELETE | `/v1/trips[/:id]` | ✔ | Synced trips (name, vehicle, distance, duration, route geometry) |
| GET | `/v1/saved-places` | ✔ | List synced saved places |
| POST | `/v1/saved-places` | ✔ | `{name,address?,category?,location{lat,lng}}` |
| DELETE | `/v1/saved-places/:id` | ✔ | Delete own place |
| POST | `/v1/reports` | guest ok | `{category,location,description?,photoUrl?}` → always `unverified`, category-based expiry |
| GET | `/v1/reports/near?lat&lng&radius` | – | Active reports near a point (PostGIS `ST_DWithin`) |
| POST | `/v1/reports/:id/vote` | ✔ | `{vote:"confirm"\|"reject"}` — one vote per user; promotion rules in code |
| GET | `/v1/alerts/near?lat&lng&radius&vehicle` | – | Road alerts for vehicle, unexpired |
| POST | `/v1/alerts` | admin key | Create alert; `source` (provenance) required; header `x-admin-key` |
| POST | `/v1/route` | – | `{origin,destination,waypoints[],vehicle,avoidTolls,avoidFerries,alternatives}` → Valhalla response; 503 until `VALHALLA_URL` is set |

Validation: Zod schemas in `packages/validation`. Rate limit: 300 req/min/IP
(in-memory; move to Redis at scale). Passwords: bcrypt(12). Refresh tokens
stored hashed. Secrets via env only — never in the repo or frontend bundle.
