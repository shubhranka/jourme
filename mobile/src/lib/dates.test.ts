// Runs under plain Node from the repo root (`npm test`).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { formatLongDate, monthGrid, relativeDay } from './dates.ts';

test('long date: the year only when it isn’t this year', () => {
  assert.equal(formatLongDate('2026-12-03', 2026), 'Thursday, 3 December');
  assert.equal(formatLongDate('2025-12-03', 2026), 'Wednesday, 3 December 2025');
  assert.equal(formatLongDate('2027-01-01', 2026), 'Friday, 1 January 2027');
});

test('relative day: today, yesterday, else the long date', () => {
  assert.equal(relativeDay('2026-12-03', '2026-12-03'), 'Today');
  assert.equal(relativeDay('2026-12-02', '2026-12-03'), 'Yesterday');
  assert.equal(relativeDay('2026-03-29', '2026-03-30'), 'Yesterday', 'across a DST change');
});

test('month grid: Monday first', () => {
  const dec = monthGrid(2026, 11); // 1 December 2026 is a Tuesday
  assert.deepEqual(dec.slice(0, 3), [null, 1, 2]);
  assert.equal(dec.length, 1 + 31);
  assert.deepEqual(monthGrid(2026, 1).slice(0, 7), [null, null, null, null, null, null, 1], '1 February 2026 is a Sunday');
});
