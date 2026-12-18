import { test } from 'node:test';
import assert from 'node:assert/strict';
import { haversineMeters, bearingDeg, projectOnRoute, alertsToAnnounce, osrmInstructionVi } from '../src/index.ts';
import type { RoadAlert } from '../../shared/src/index.ts';

const HCMC = { lat: 10.7769, lng: 106.7009 };
const HANOI = { lat: 21.0285, lng: 105.8542 };
const DANANG = { lat: 16.0544, lng: 108.2022 };

test('haversine: HCMC–Hanoi ≈ 1140 km, HCMC–Da Nang ≈ 610 km', () => {
  assert.ok(Math.abs(haversineMeters(HCMC, HANOI) / 1000 - 1140) < 25);
  assert.ok(Math.abs(haversineMeters(HCMC, DANANG) / 1000 - 610) < 25);
});

test('bearing HCMC -> Hanoi is roughly north', () => {
  const b = bearingDeg(HCMC, HANOI);
  assert.ok(b > 330 || b < 30, `bearing ${b}`);
});

test('projectOnRoute: point beside route reports off-route distance', () => {
  const route: [number, number][] = [[106.70, 10.77], [106.71, 10.77], [106.72, 10.77]];
  const on = projectOnRoute({ lat: 10.77, lng: 106.715 }, route);
  assert.ok(on.offMeters < 5 && on.alongMeters > 1500);
  const off = projectOnRoute({ lat: 10.78, lng: 106.715 }, route); // ~1.1 km north
  assert.ok(off.offMeters > 900);
});

const alert = (patch: Partial<RoadAlert>): RoadAlert => ({
  id: 'a1', category: 'flood', location: { lat: 10.7800, lng: 106.7009 },
  directionDeg: 0, vehicles: ['motorcycle', 'car'], source: 'test',
  verification: 'verified', confidence: 0.9,
  createdAt: '2026-12-18T00:00:00Z', updatedAt: '2026-12-18T00:00:00Z', expiresAt: null,
  ...patch,
});

test('alert ahead in same direction triggers; opposite direction does not', () => {
  const ahead = alertsToAnnounce(HCMC, 0, 'motorcycle', [alert({})], new Set());
  assert.equal(ahead.length, 1);
  const opposite = alertsToAnnounce(HCMC, 180, 'motorcycle', [alert({})], new Set());
  assert.equal(opposite.length, 0);
});

test('expired, rejected, wrong-vehicle and already-announced alerts stay silent', () => {
  const now = new Date('2026-12-18T12:00:00Z');
  assert.equal(alertsToAnnounce(HCMC, 0, 'car', [alert({ expiresAt: '2026-12-18T11:00:00Z' })], new Set(), { now }).length, 0);
  assert.equal(alertsToAnnounce(HCMC, 0, 'car', [alert({ verification: 'rejected' })], new Set()).length, 0);
  assert.equal(alertsToAnnounce(HCMC, 0, 'car', [alert({ vehicles: ['motorcycle'] })], new Set()).length, 0);
  assert.equal(alertsToAnnounce(HCMC, 0, 'car', [alert({})], new Set(['a1'])).length, 0);
});

test('Vietnamese maneuver instructions', () => {
  assert.equal(osrmInstructionVi('turn', 'left', 'Nguyễn Huệ'), 'Rẽ trái vào Nguyễn Huệ');
  assert.equal(osrmInstructionVi('arrive', undefined), 'Đã đến nơi');
  assert.equal(osrmInstructionVi('roundabout', undefined), 'Vào vòng xuyến');
});
