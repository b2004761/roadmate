// Integration test (in-memory store): register -> me -> saved/trips sync ->
// refresh rotation -> logout revocation. Run: npm run test:api
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { app } from '../src/index.ts';

after(async () => { await app.close(); });

const email = `scott-${Date.now()}@example.com`;
let access = '';
let refresh = '';

test('register + me + profile update', async () => {
  const reg = await app.inject({
    method: 'POST', url: '/v1/auth/register',
    payload: { email, password: 'matkhau123', displayName: 'Scott' },
  });
  assert.equal(reg.statusCode, 200);
  ({ accessToken: access, refreshToken: refresh } = reg.json());
  assert.ok(access && refresh);

  const me = await app.inject({ method: 'GET', url: '/v1/auth/me', headers: { authorization: `Bearer ${access}` } });
  assert.equal(me.json().user.email, email);

  const patch = await app.inject({
    method: 'PATCH', url: '/v1/auth/me',
    headers: { authorization: `Bearer ${access}` }, payload: { displayName: 'Scott RM' },
  });
  assert.equal(patch.json().user.displayName, 'Scott RM');
});

test('saved places + trips sync round-trip', async () => {
  const auth = { authorization: `Bearer ${access}` };
  const place = await app.inject({
    method: 'POST', url: '/v1/saved-places', headers: auth,
    payload: { name: 'Đà Lạt', location: { lat: 11.9404, lng: 108.4419 } },
  });
  assert.equal(place.statusCode, 201);

  const trip = await app.inject({
    method: 'POST', url: '/v1/trips', headers: auth,
    payload: {
      name: 'TP.HCM → Đà Lạt', vehicle: 'motorcycle',
      distanceMeters: 298000, durationSeconds: 13740,
      geometry: [[106.7009, 10.7769], [108.4419, 11.9404]],
    },
  });
  assert.equal(trip.statusCode, 201);

  const places = await app.inject({ method: 'GET', url: '/v1/saved-places', headers: auth });
  assert.equal(places.json().places[0].name, 'Đà Lạt');
  const trips = await app.inject({ method: 'GET', url: '/v1/trips', headers: auth });
  assert.equal(trips.json().trips[0].distanceMeters, 298000);
  assert.equal(trips.json().trips[0].geometry.length, 2);

  // Another user must not see them.
  const other = await app.inject({
    method: 'POST', url: '/v1/auth/register',
    payload: { email: `other-${Date.now()}@example.com`, password: 'matkhau123', displayName: 'Other' },
  });
  const otherPlaces = await app.inject({
    method: 'GET', url: '/v1/saved-places',
    headers: { authorization: `Bearer ${other.json().accessToken}` },
  });
  assert.equal(otherPlaces.json().places.length, 0);
});

test('refresh rotates and logout revokes', async () => {
  const rotated = await app.inject({
    method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: refresh },
  });
  assert.equal(rotated.statusCode, 200);
  const newRefresh = rotated.json().refreshToken;
  assert.notEqual(newRefresh, refresh);

  const reuse = await app.inject({
    method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: refresh },
  });
  assert.equal(reuse.statusCode, 401);

  await app.inject({ method: 'POST', url: '/v1/auth/logout', payload: { refreshToken: newRefresh } });
  const afterLogout = await app.inject({
    method: 'POST', url: '/v1/auth/refresh', payload: { refreshToken: newRefresh },
  });
  assert.equal(afterLogout.statusCode, 401);
});

test('unauthenticated sync endpoints are rejected', async () => {
  for (const url of ['/v1/saved-places', '/v1/trips', '/v1/auth/me']) {
    const res = await app.inject({ method: 'GET', url });
    assert.equal(res.statusCode, 401, url);
  }
});
