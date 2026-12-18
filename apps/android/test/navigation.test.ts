import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodePolyline6, parseOsrmRoutes, parseValhallaRoutes, projectOnRoute, routeBounds,
} from '../src/lib/navigation.ts';

// Reference encoder (test-only) to build Valhalla-shaped fixtures.
function encodePolyline6(coords: [number, number][]): string {
  let out = '', prevLat = 0, prevLng = 0;
  for (const [lng, lat] of coords) {
    for (const value of [Math.round(lat * 1e6) - prevLat, Math.round(lng * 1e6) - prevLng]) {
      let v = value < 0 ? ~(value << 1) : value << 1;
      while (v >= 0x20) { out += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; }
      out += String.fromCharCode(v + 63);
    }
    prevLat = Math.round(lat * 1e6); prevLng = Math.round(lng * 1e6);
  }
  return out;
}

test('polyline6 round-trip (HCMC coordinates)', () => {
  const coords: [number, number][] = [[106.7009, 10.7769], [106.71, 10.78], [106.72, 10.79]];
  const decoded = decodePolyline6(encodePolyline6(coords));
  assert.equal(decoded.length, 3);
  assert.ok(Math.abs(decoded[0][0] - 106.7009) < 1e-6);
  assert.ok(Math.abs(decoded[2][1] - 10.79) < 1e-6);
});

test('parseValhallaRoutes: geometry, maneuvers, motorcycle profile flag', () => {
  const shape = encodePolyline6([[106.7009, 10.7769], [106.71, 10.78], [108.4419, 11.9404]]);
  const routes = parseValhallaRoutes({
    trip: {
      summary: { length: 298.2, time: 13740 },
      legs: [{
        shape,
        maneuvers: [
          { instruction: 'Đi về hướng bắc', length: 1.2, begin_shape_index: 0, type: 1 },
          { instruction: 'Rẽ trái vào QL20', length: 297, begin_shape_index: 1, type: 15, street_names: ['QL20'] },
        ],
      }],
    },
  }, 'motorcycle');
  assert.equal(routes.length, 1);
  assert.equal(routes[0].engine, 'valhalla');
  assert.equal(routes[0].motorcycleProfileApplied, true);
  assert.equal(routes[0].distanceMeters, 298200);
  assert.equal(routes[0].maneuvers[1].instructionVi, 'Rẽ trái vào QL20');
  assert.equal(routes[0].maneuvers[1].atMeters, 1200);
});

test('parseOsrmRoutes: Vietnamese maneuvers, demo engine labelled', () => {
  const routes = parseOsrmRoutes({
    code: 'Ok',
    routes: [{
      distance: 5000, duration: 900,
      geometry: { coordinates: [[106.7, 10.77], [106.71, 10.78]] },
      legs: [{
        summary: 'Nguyễn Huệ',
        steps: [
          { distance: 100, name: 'Nguyễn Huệ', maneuver: { type: 'depart', location: [106.7, 10.77] } },
          { distance: 4900, name: 'Lê Lợi', maneuver: { type: 'turn', modifier: 'left', location: [106.705, 10.775] } },
        ],
      }],
    }],
  }, 'motorcycle');
  assert.equal(routes[0].engine, 'osrm-demo');
  assert.equal(routes[0].motorcycleProfileApplied, false);
  assert.equal(routes[0].maneuvers[1].instructionVi, 'Rẽ trái vào Lê Lợi');
  assert.equal(routes[0].maneuvers[1].atMeters, 100);
});

test('projectOnRoute + bounds', () => {
  const route: [number, number][] = [[106.70, 10.77], [106.72, 10.77]];
  const proj = projectOnRoute({ lat: 10.7705, lng: 106.71 }, route);
  assert.ok(proj.offMeters < 80 && proj.alongMeters > 900);
  const b = routeBounds(route);
  assert.deepEqual(b.ne, [106.72, 10.77]);
  assert.deepEqual(b.sw, [106.70, 10.77]);
});
