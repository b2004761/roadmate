import { test } from 'node:test';
import assert from 'node:assert/strict';
import { foldVietnamese, formatDistanceVi, formatDurationVi, isInVietnam } from '../src/index.ts';

test('diacritics folding for search', () => {
  assert.equal(foldVietnamese('Đà Lạt'), 'da lat');
  assert.equal(foldVietnamese('Hồ Chí Minh'), 'ho chi minh');
  assert.equal(foldVietnamese('Đèo Hải Vân'), 'deo hai van');
});

test('Vietnamese formatting', () => {
  assert.equal(formatDistanceVi(350), '350 m');
  assert.equal(formatDistanceVi(12345), '12,3 km');
  assert.equal(formatDurationVi(2700), '45 phút');
  assert.equal(formatDurationVi(5400), '1 giờ 30 phút');
});

test('Vietnam bounds', () => {
  assert.ok(isInVietnam({ lat: 10.77, lng: 106.70 }));
  assert.ok(!isInVietnam({ lat: 13.75, lng: 100.50 })); // Bangkok
});
