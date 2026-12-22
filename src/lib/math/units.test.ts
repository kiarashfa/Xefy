import test from 'node:test';
import assert from 'node:assert/strict';
import { formatDuration } from './units.ts';

test('times under two days read in hours and minutes', () => {
  assert.equal(formatDuration(45), '45m');
  assert.equal(formatDuration(90), '1h 30m');
  assert.equal(formatDuration(24 * 60), '24h');
  assert.equal(formatDuration(48 * 60 - 1), '47h 59m');
});

test('from two days, times read in days and whole hours', () => {
  assert.equal(formatDuration(48 * 60), '2d');
  assert.equal(formatDuration(109 * 60 + 5), '4d 13h');
  assert.equal(formatDuration(72 * 60 - 20), '3d');
});

test('from a week, times read in whole days', () => {
  assert.equal(formatDuration(672 * 60 + 20), '28d');
  assert.equal(formatDuration(1346 * 60 + 5), '56d');
  assert.equal(formatDuration(7 * 24 * 60 - 5), '7d');
});
