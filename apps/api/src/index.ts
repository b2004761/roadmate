// ROADMate API v1 — Fastify + PostgreSQL/PostGIS.
// Without DATABASE_URL it runs on an in-memory store for local development
// only (health endpoint reports the mode). Production must set DATABASE_URL,
// JWT_SECRET and ADMIN_KEY. Precise location history is never stored:
// only points users explicitly submit (reports, saved places).
import Fastify from 'fastify';
import cors from '@fastify/cors';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import pg from 'pg';
import { loginSchema, profileSchema, registerSchema, reportSchema, routeRequestSchema, savedPlaceSchema, tripSchema } from '@roadmate/validation';
import { haversineMeters } from '@roadmate/navigation';
import type { CommunityReport, RoadAlert } from '@roadmate/shared';

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '0.0.0.0';
const JWT_SECRET = process.env.JWT_SECRET || 'dev-only-change-me';
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const VALHALLA_URL = process.env.VALHALLA_URL || '';

const pool = process.env.DATABASE_URL ? new pg.Pool({ connectionString: process.env.DATABASE_URL }) : null;

// ---- in-memory dev store (used only when no DATABASE_URL) ----
interface User { id: string; email: string; passwordHash: string; displayName: string; reputation: number }
const mem = {
  users: new Map<string, User>(),
  refresh: new Map<string, string>(), // tokenHash -> userId
  saved: new Map<string, any[]>(),
  trips: new Map<string, any[]>(),
  reports: [] as CommunityReport[],
  alerts: [] as RoadAlert[],
  votes: new Set<string>(),
};

const REPORT_TTL_HOURS: Record<string, number> = {
  accident: 4, flood: 12, landslide: 48, pothole: 168, construction: 336,
  closure: 24, damaged_sign: 336, map_error: 720, hazard: 12,
};

const app = Fastify({ logger: true });
await app.register(cors, {
  origin: (process.env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()),
});

// Simple per-IP rate limit (replace with Redis-backed limiter at scale).
const buckets = new Map<string, { count: number; reset: number }>();
app.addHook('onRequest', async (req, reply) => {
  const now = Date.now();
  const b = buckets.get(req.ip) ?? { count: 0, reset: now + 60_000 };
  if (now > b.reset) { b.count = 0; b.reset = now + 60_000; }
  b.count += 1;
  buckets.set(req.ip, b);
  if (b.count > 300) return reply.code(429).send({ error: 'rate_limited' });
});

function signAccess(user: User): string {
  return jwt.sign({ sub: user.id, email: user.email }, JWT_SECRET, { expiresIn: '15m' });
}
async function issueRefresh(userId: string): Promise<string> {
  const token = randomBytes(32).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  const expires = new Date(Date.now() + 30 * 86400_000);
  if (pool) {
    await pool.query('INSERT INTO refresh_tokens (user_id, token_hash, expires_at) VALUES ($1,$2,$3)',
      [userId, hash, expires]);
  } else mem.refresh.set(hash, userId);
  return token;
}

async function requireAuth(req: any, reply: any): Promise<User | null> {
  const header = req.headers.authorization as string | undefined;
  if (!header?.startsWith('Bearer ')) { reply.code(401).send({ error: 'unauthorized' }); return null; }
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET) as any;
    if (pool) {
      const { rows } = await pool.query(
        'SELECT id, email, password_hash AS "passwordHash", display_name AS "displayName", reputation FROM users WHERE id=$1',
        [payload.sub]);
      if (!rows[0]) { reply.code(401).send({ error: 'unauthorized' }); return null; }
      return rows[0];
    }
    const user = [...mem.users.values()].find((u) => u.id === payload.sub);
    if (!user) { reply.code(401).send({ error: 'unauthorized' }); return null; }
    return user;
  } catch { reply.code(401).send({ error: 'unauthorized' }); return null; }
}

app.get('/health', async () => ({
  ok: true, service: 'roadmate-api', version: '0.1.0',
  store: pool ? 'postgres' : 'memory-dev',
  valhallaConfigured: Boolean(VALHALLA_URL),
}));

// ---------- Auth ----------
app.post('/v1/auth/register', async (req, reply) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  const { email, password, displayName } = parsed.data;
  const passwordHash = await bcrypt.hash(password, 12);
  let user: User;
  if (pool) {
    try {
      const { rows } = await pool.query(
        `INSERT INTO users (email, password_hash, display_name) VALUES ($1,$2,$3)
         RETURNING id, email, password_hash AS "passwordHash", display_name AS "displayName", reputation`,
        [email.toLowerCase(), passwordHash, displayName]);
      user = rows[0];
    } catch { return reply.code(409).send({ error: 'email_taken' }); }
  } else {
    if (mem.users.has(email.toLowerCase())) return reply.code(409).send({ error: 'email_taken' });
    user = { id: randomUUID(), email: email.toLowerCase(), passwordHash, displayName, reputation: 0 };
    mem.users.set(user.email, user);
  }
  return { accessToken: signAccess(user), refreshToken: await issueRefresh(user.id),
    user: { id: user.id, email: user.email, displayName: user.displayName } };
});

app.post('/v1/auth/login', async (req, reply) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation' });
  const { email, password } = parsed.data;
  let user: User | undefined;
  if (pool) {
    const { rows } = await pool.query(
      'SELECT id, email, password_hash AS "passwordHash", display_name AS "displayName", reputation FROM users WHERE email=$1',
      [email.toLowerCase()]);
    user = rows[0];
  } else user = mem.users.get(email.toLowerCase());
  if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
    return reply.code(401).send({ error: 'invalid_credentials' });
  }
  return { accessToken: signAccess(user), refreshToken: await issueRefresh(user.id),
    user: { id: user.id, email: user.email, displayName: user.displayName } };
});

app.post('/v1/auth/refresh', async (req, reply) => {
  const token = (req.body as any)?.refreshToken as string | undefined;
  if (!token) return reply.code(400).send({ error: 'validation' });
  const hash = createHash('sha256').update(token).digest('hex');
  let userId: string | undefined;
  if (pool) {
    const { rows } = await pool.query(
      'DELETE FROM refresh_tokens WHERE token_hash=$1 AND expires_at>now() RETURNING user_id', [hash]);
    userId = rows[0]?.user_id;
  } else { userId = mem.refresh.get(hash); mem.refresh.delete(hash); }
  if (!userId) return reply.code(401).send({ error: 'invalid_refresh_token' });
  // Rotate: old token is already invalidated above.
  const accessToken = jwt.sign({ sub: userId }, JWT_SECRET, { expiresIn: '15m' });
  return { accessToken, refreshToken: await issueRefresh(userId) };
});

// ---------- Saved places (sync Web <-> Android) ----------
app.get('/v1/saved-places', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  if (pool) {
    const { rows } = await pool.query(
      `SELECT id, name, address, category,
              ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng, created_at
       FROM saved_places WHERE user_id=$1 ORDER BY created_at DESC`, [user.id]);
    return { places: rows.map((r: any) => ({ ...r, location: { lat: r.lat, lng: r.lng } })) };
  }
  return { places: mem.saved.get(user.id) ?? [] };
});

app.post('/v1/saved-places', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const parsed = savedPlaceSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  const p = parsed.data;
  if (pool) {
    const { rows } = await pool.query(
      `INSERT INTO saved_places (user_id, name, address, category, location)
       VALUES ($1,$2,$3,$4, ST_SetSRID(ST_MakePoint($5,$6),4326)::geography) RETURNING id`,
      [user.id, p.name, p.address ?? null, p.category ?? null, p.location.lng, p.location.lat]);
    return reply.code(201).send({ id: rows[0].id, ...p });
  }
  const place = { id: randomUUID(), ...p, createdAt: new Date().toISOString() };
  mem.saved.set(user.id, [place, ...(mem.saved.get(user.id) ?? [])]);
  return reply.code(201).send(place);
});

app.delete('/v1/saved-places/:id', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const { id } = req.params as any;
  if (pool) await pool.query('DELETE FROM saved_places WHERE id=$1 AND user_id=$2', [id, user.id]);
  else mem.saved.set(user.id, (mem.saved.get(user.id) ?? []).filter((p) => p.id !== id));
  return { ok: true };
});

// ---------- Community reports ----------
app.post('/v1/reports', async (req, reply) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  const r = parsed.data;
  const expiresAt = new Date(Date.now() + (REPORT_TTL_HOURS[r.category] ?? 12) * 3600_000);
  // A report is NEVER auto-verified. Verification needs community votes or moderation.
  if (pool) {
    const { rows } = await pool.query(
      `INSERT INTO reports (category, location, description, photo_url, expires_at)
       VALUES ($1, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography, $4, $5, $6)
       RETURNING id, created_at`, [r.category, r.location.lng, r.location.lat, r.description ?? null, r.photoUrl ?? null, expiresAt]);
    return reply.code(201).send({ id: rows[0].id, verification: 'unverified', expiresAt });
  }
  const report: CommunityReport = {
    id: randomUUID(), category: r.category, location: r.location,
    description: r.description, photoUrl: r.photoUrl, verification: 'unverified',
    confirmations: 0, rejections: 0, createdAt: new Date().toISOString(), expiresAt: expiresAt.toISOString(),
  };
  mem.reports.unshift(report);
  return reply.code(201).send(report);
});

app.get('/v1/reports/near', async (req) => {
  const q = req.query as any;
  const center = { lat: Number(q.lat), lng: Number(q.lng) };
  const radius = Math.min(Number(q.radius || 5000), 50000);
  if (pool) {
    const { rows } = await pool.query(
      `SELECT id, category, description, verification, confirmations, rejections,
              ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
              created_at, expires_at
       FROM reports
       WHERE expires_at > now() AND verification <> 'rejected'
         AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography, $3)
       ORDER BY created_at DESC LIMIT 200`, [center.lng, center.lat, radius]);
    return { reports: rows.map((r: any) => ({ ...r, location: { lat: r.lat, lng: r.lng } })) };
  }
  const now = Date.now();
  return { reports: mem.reports.filter((r) =>
    new Date(r.expiresAt).getTime() > now && r.verification !== 'rejected'
    && haversineMeters(center, r.location) <= radius) };
});

app.post('/v1/reports/:id/vote', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const { id } = req.params as any;
  const vote = (req.body as any)?.vote as string;
  if (vote !== 'confirm' && vote !== 'reject') return reply.code(400).send({ error: 'validation' });
  if (pool) {
    try {
      await pool.query('INSERT INTO report_votes (report_id, user_id, vote) VALUES ($1,$2,$3)', [id, user.id, vote]);
    } catch { return reply.code(409).send({ error: 'already_voted' }); }
    const { rows } = await pool.query(
      `UPDATE reports SET
         confirmations = confirmations + ($2='confirm')::int,
         rejections = rejections + ($2='reject')::int
       WHERE id=$1 RETURNING confirmations, rejections`, [id, vote]);
    if (!rows[0]) return reply.code(404).send({ error: 'not_found' });
    const { confirmations, rejections } = rows[0];
    const verification = confirmations >= 3 && confirmations > rejections * 2 ? 'community'
      : rejections >= 3 && rejections > confirmations * 2 ? 'rejected' : 'unverified';
    await pool.query('UPDATE reports SET verification=$2 WHERE id=$1', [id, verification]);
    return { id, confirmations, rejections, verification };
  }
  const key = `${id}:${user.id}`;
  if (mem.votes.has(key)) return reply.code(409).send({ error: 'already_voted' });
  const report = mem.reports.find((r) => r.id === id);
  if (!report) return reply.code(404).send({ error: 'not_found' });
  mem.votes.add(key);
  if (vote === 'confirm') report.confirmations += 1; else report.rejections += 1;
  report.verification = report.confirmations >= 3 && report.confirmations > report.rejections * 2 ? 'community'
    : report.rejections >= 3 && report.rejections > report.confirmations * 2 ? 'rejected' : 'unverified';
  return report;
});

// ---------- Road alerts (verified data only enters via admin/import with provenance) ----------
app.get('/v1/alerts/near', async (req) => {
  const q = req.query as any;
  const center = { lat: Number(q.lat), lng: Number(q.lng) };
  const radius = Math.min(Number(q.radius || 5000), 50000);
  const vehicle = q.vehicle === 'car' ? 'car' : 'motorcycle';
  if (pool) {
    const { rows } = await pool.query(
      `SELECT id, category, direction_deg AS "directionDeg", road_name AS "roadName",
              vehicles, speed_limit_kmh AS "speedLimitKmh", source, verification, confidence,
              ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
              created_at AS "createdAt", updated_at AS "updatedAt", expires_at AS "expiresAt"
       FROM road_alerts
       WHERE verification <> 'rejected' AND (expires_at IS NULL OR expires_at > now())
         AND $3 = ANY(vehicles)
         AND ST_DWithin(location, ST_SetSRID(ST_MakePoint($1,$2),4326)::geography, $4)
       LIMIT 300`, [center.lng, center.lat, vehicle, radius]);
    return { alerts: rows.map((r: any) => ({ ...r, location: { lat: r.lat, lng: r.lng } })) };
  }
  const now = Date.now();
  return { alerts: mem.alerts.filter((a) =>
    a.verification !== 'rejected' && a.vehicles.includes(vehicle)
    && (!a.expiresAt || new Date(a.expiresAt).getTime() > now)
    && haversineMeters(center, a.location) <= radius) };
});

app.post('/v1/alerts', async (req, reply) => {
  if (!ADMIN_KEY || req.headers['x-admin-key'] !== ADMIN_KEY) {
    return reply.code(403).send({ error: 'admin_only' });
  }
  const a = req.body as any;
  if (!a?.category || !a?.location || !a?.source) {
    return reply.code(400).send({ error: 'category, location and source (provenance) are required' });
  }
  const alert: RoadAlert = {
    id: randomUUID(), category: a.category, location: a.location,
    directionDeg: a.directionDeg ?? null, roadName: a.roadName,
    vehicles: a.vehicles ?? ['motorcycle', 'car'], speedLimitKmh: a.speedLimitKmh,
    source: a.source, verification: a.verification ?? 'unverified',
    confidence: a.confidence ?? 0.5,
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    expiresAt: a.expiresAt ?? null,
  };
  if (pool) {
    const { rows } = await pool.query(
      `INSERT INTO road_alerts (category, location, direction_deg, road_name, vehicles,
         speed_limit_kmh, source, verification, confidence, expires_at)
       VALUES ($1, ST_SetSRID(ST_MakePoint($2,$3),4326)::geography, $4,$5,$6,$7,$8,$9,$10,$11)
       RETURNING id`,
      [alert.category, alert.location.lng, alert.location.lat, alert.directionDeg,
       alert.roadName ?? null, alert.vehicles, alert.speedLimitKmh ?? null,
       alert.source, alert.verification, alert.confidence, alert.expiresAt]);
    alert.id = rows[0].id;
  } else mem.alerts.unshift(alert);
  return reply.code(201).send(alert);
});


// ---------- Profile / session ----------
app.get('/v1/auth/me', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  return { user: { id: user.id, email: user.email, displayName: user.displayName, reputation: user.reputation } };
});

app.patch('/v1/auth/me', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const parsed = profileSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  if (pool) {
    await pool.query('UPDATE users SET display_name=$2 WHERE id=$1', [user.id, parsed.data.displayName]);
  } else user.displayName = parsed.data.displayName;
  return { user: { id: user.id, email: user.email, displayName: parsed.data.displayName } };
});

app.post('/v1/auth/logout', async (req) => {
  // Revoke the presented refresh token; access tokens expire within 15 minutes.
  const token = (req.body as any)?.refreshToken as string | undefined;
  if (token) {
    const hash = createHash('sha256').update(token).digest('hex');
    if (pool) await pool.query('DELETE FROM refresh_tokens WHERE token_hash=$1', [hash]);
    else mem.refresh.delete(hash);
  }
  return { ok: true };
});

// Password recovery needs an email sender (SMTP/Resend/...). Until one is
// configured this returns a generic response and sends nothing — it must
// never reveal whether an account exists.
app.post('/v1/auth/forgot-password', async (req, reply) => {
  const email = (req.body as any)?.email as string | undefined;
  if (!email || !email.includes('@')) return reply.code(400).send({ error: 'validation' });
  return { ok: true, detail: 'If the account exists, reset instructions will be sent when email delivery is configured.' };
});

// ---------- Trips (sync Web <-> Android) ----------
app.get('/v1/trips', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  if (pool) {
    const { rows } = await pool.query(
      `SELECT id, name, vehicle, distance_meters AS "distanceMeters",
              duration_seconds AS "durationSeconds", notes, created_at AS "createdAt",
              ST_AsGeoJSON(route)::json AS route
       FROM trips WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`, [user.id]);
    return { trips: rows.map((r: any) => ({ ...r, geometry: r.route?.coordinates ?? [], route: undefined })) };
  }
  return { trips: mem.trips.get(user.id) ?? [] };
});

app.post('/v1/trips', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const parsed = tripSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  const t = parsed.data;
  if (pool) {
    const geojson = t.geometry?.length
      ? JSON.stringify({ type: 'LineString', coordinates: t.geometry }) : null;
    const { rows } = await pool.query(
      `INSERT INTO trips (user_id, name, vehicle, route, distance_meters, duration_seconds, notes)
       VALUES ($1,$2,$3, CASE WHEN $4::text IS NULL THEN NULL
                 ELSE ST_SetSRID(ST_GeomFromGeoJSON($4),4326)::geography END, $5,$6,$7)
       RETURNING id, created_at AS "createdAt"`,
      [user.id, t.name, t.vehicle, geojson, t.distanceMeters ?? null, t.durationSeconds ?? null, t.notes ?? null]);
    return reply.code(201).send({ id: rows[0].id, createdAt: rows[0].createdAt, ...t });
  }
  const trip = { id: randomUUID(), ...t, geometry: t.geometry ?? [], createdAt: new Date().toISOString() };
  mem.trips.set(user.id, [trip, ...(mem.trips.get(user.id) ?? [])]);
  return reply.code(201).send(trip);
});

app.delete('/v1/trips/:id', async (req, reply) => {
  const user = await requireAuth(req, reply);
  if (!user) return;
  const { id } = req.params as any;
  if (pool) await pool.query('DELETE FROM trips WHERE id=$1 AND user_id=$2', [id, user.id]);
  else mem.trips.set(user.id, (mem.trips.get(user.id) ?? []).filter((t) => t.id !== id));
  return { ok: true };
});

// ---------- Routing proxy (Valhalla: real motorcycle + car costing) ----------
app.post('/v1/route', async (req, reply) => {
  const parsed = routeRequestSchema.safeParse(req.body);
  if (!parsed.success) return reply.code(400).send({ error: 'validation', issues: parsed.error.issues });
  if (!VALHALLA_URL) {
    return reply.code(503).send({
      error: 'routing_engine_not_configured',
      detail: 'Set VALHALLA_URL to a self-hosted Valhalla with Vietnam tiles. Clients may fall back to a labelled demo engine.',
    });
  }
  const r = parsed.data;
  const costing = r.vehicle === 'motorcycle' ? 'motorcycle' : 'auto';
  const res = await fetch(`${VALHALLA_URL}/route`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      locations: [r.origin, ...r.waypoints, r.destination].map((p) => ({ lat: p.lat, lon: p.lng })),
      costing,
      costing_options: { [costing]: { use_tolls: r.avoidTolls ? 0 : 0.5, use_ferry: r.avoidFerries ? 0 : 0.5 } },
      alternates: r.alternatives ? 2 : 0,
      directions_options: { language: 'vi-VN', units: 'kilometers' },
    }),
  });
  if (!res.ok) return reply.code(502).send({ error: 'routing_engine_error', status: res.status });
  return res.json();
});

export { app };

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href;
if (isMain) {
  try {
    await app.listen({ port: PORT, host: HOST });
    app.log.info(`ROADMate API on ${HOST}:${PORT} store=${pool ? 'postgres' : 'memory-dev'}`);
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}
