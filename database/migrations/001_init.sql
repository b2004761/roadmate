-- ROADMate schema v1 — PostgreSQL + PostGIS.
-- Geography columns are WGS84 (SRID 4326). No precise location history table:
-- we only store points users explicitly submit.
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  display_name TEXT NOT NULL,
  reputation INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','moderator','admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens(user_id);

CREATE TABLE saved_places (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  address TEXT,
  category TEXT,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX saved_places_user_idx ON saved_places(user_id);
CREATE INDEX saved_places_geo_idx ON saved_places USING GIST(location);

CREATE TABLE trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  vehicle TEXT NOT NULL CHECK (vehicle IN ('motorcycle','car')),
  route GEOGRAPHY(LineString, 4326),
  distance_meters DOUBLE PRECISION,
  duration_seconds DOUBLE PRECISION,
  notes TEXT,
  is_public BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX trips_user_idx ON trips(user_id);

-- Road safety alerts. Provenance (source) is mandatory; speed limits/cameras
-- must never be invented — they enter only from verified imports or moderation.
CREATE TABLE road_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  direction_deg DOUBLE PRECISION CHECK (direction_deg >= 0 AND direction_deg < 360),
  road_name TEXT,
  vehicles TEXT[] NOT NULL DEFAULT '{motorcycle,car}',
  speed_limit_kmh INTEGER CHECK (speed_limit_kmh > 0 AND speed_limit_kmh <= 200),
  source TEXT NOT NULL,
  verification TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification IN ('verified','community','unverified','rejected')),
  confidence DOUBLE PRECISION NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ
);
CREATE INDEX road_alerts_geo_idx ON road_alerts USING GIST(location);
CREATE INDEX road_alerts_expiry_idx ON road_alerts(expires_at);

CREATE TABLE reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  category TEXT NOT NULL,
  location GEOGRAPHY(Point, 4326) NOT NULL,
  description TEXT,
  photo_url TEXT,
  verification TEXT NOT NULL DEFAULT 'unverified'
    CHECK (verification IN ('verified','community','unverified','rejected')),
  confirmations INTEGER NOT NULL DEFAULT 0,
  rejections INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX reports_geo_idx ON reports USING GIST(location);
CREATE INDEX reports_expiry_idx ON reports(expires_at);

CREATE TABLE report_votes (
  report_id UUID NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  vote TEXT NOT NULL CHECK (vote IN ('confirm','reject')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (report_id, user_id)
);

-- Administrative areas (34 provinces/cities after the 2025 reorganisation;
-- keep historical rows with valid_from/valid_to instead of overwriting).
CREATE TABLE admin_areas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name_vi TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('province','district','ward')),
  boundary GEOGRAPHY(MultiPolygon, 4326),
  valid_from DATE,
  valid_to DATE,
  source TEXT NOT NULL DEFAULT 'openstreetmap'
);
CREATE INDEX admin_areas_geo_idx ON admin_areas USING GIST(boundary);

-- Offline map packages (province PMTiles + Valhalla tile sets), versioned.
CREATE TABLE map_packages (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  region TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('pmtiles','valhalla','search')),
  version TEXT NOT NULL,
  url TEXT NOT NULL,
  size_bytes BIGINT,
  sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (region, kind, version)
);
