// Runs under plain Node from the repo root (`npm test`), like the coach's tests.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { TrackerCounts, WeekScore } from '@/data/types';

import { barHeights, scoreTrend, severity, trackerRows, trackerStatus } from './progress-rules.ts';
import { snippetParts } from './text.ts';

const TODAY = '2026-12-03';

const counts = (over: Partial<TrackerCounts>): TrackerCounts => ({
  slug: 'articles',
  name: 'Articles (a / the)',
  total: 1,
  firstSeen: '2026-11-01',
  last30: 0,
  last14: 0,
  prev14: 0,
  inLast6: 0,
  correctInLast6: 0,
  ...over,
});

test('tracker: mastered needs 3+ ever, none in the last 6 scored entries and 2+ correct uses', () => {
  assert.equal(trackerStatus(counts({ total: 4, correctInLast6: 2 }), TODAY), 'mastered');
  assert.equal(trackerStatus(counts({ total: 4, correctInLast6: 1 }), TODAY), null, 'one correct use is not enough');
  assert.equal(trackerStatus(counts({ total: 2, correctInLast6: 3 }), TODAY), null, 'two mistakes ever is not enough');
  assert.equal(
    trackerStatus(counts({ total: 6, inLast6: 1, correctInLast6: 4, last30: 1, last14: 0, prev14: 1 }), TODAY),
    'improving',
    'a mistake in the last 6 entries blocks mastery',
  );
});

test('tracker: nothing in 30 days and not mastered is hidden', () => {
  assert.equal(trackerStatus(counts({ total: 9, last30: 0 }), TODAY), null);
});

test('tracker: a first mistake is new for 14 days, then improving', () => {
  assert.equal(trackerStatus(counts({ firstSeen: '2026-11-30', last30: 1, last14: 1 }), TODAY), 'new');
  assert.equal(trackerStatus(counts({ firstSeen: '2026-11-20', last30: 1, last14: 1 }), TODAY), 'new', '13 days ago');
  assert.equal(trackerStatus(counts({ firstSeen: '2026-11-19', last30: 1, prev14: 1 }), TODAY), 'improving', '14 days ago');
});

test('tracker: needs work at 5+ in 30 days or when rising', () => {
  assert.equal(trackerStatus(counts({ total: 11, last30: 11, last14: 5, prev14: 6 }), TODAY), 'needs-work', '5+ wins even when falling');
  assert.equal(trackerStatus(counts({ total: 5, last30: 3, last14: 3, prev14: 0 }), TODAY), 'needs-work', 'rising');
  assert.equal(trackerStatus(counts({ total: 4, last30: 4, last14: 2, prev14: 2 }), TODAY), 'needs-work', 'steady');
  assert.equal(trackerStatus(counts({ total: 3, last30: 1, last14: 1, prev14: 0 }), TODAY), 'needs-work', 'back again after a while');
});

test('tracker: improving when fewer than the 14 days before', () => {
  assert.equal(trackerStatus(counts({ total: 3, last30: 3, last14: 1, prev14: 2 }), TODAY), 'improving');
  assert.equal(trackerStatus(counts({ total: 4, last30: 1, last14: 0, prev14: 1 }), TODAY), 'improving');
  assert.equal(trackerStatus(counts({ total: 4, last30: 1, last14: 0, prev14: 0 }), TODAY), 'improving', 'only 28–29 days ago');
});

test('tracker rows: three open rows by urgency, then one mastered', () => {
  const rows = trackerRows(
    [
      counts({ slug: 'possessive', name: 'Possessive', firstSeen: '2026-12-01', last30: 1, last14: 1 }),
      counts({ slug: 'plurals', name: 'Plurals', total: 3, last30: 3, last14: 1, prev14: 2 }),
      counts({ slug: 'prepositions', name: 'Prepositions', total: 7, correctInLast6: 3 }),
      counts({ slug: 'articles', total: 11, last30: 11, last14: 6, prev14: 5 }),
      counts({ slug: 'spelling', name: 'Spelling', total: 2, last30: 2, last14: 0, prev14: 2 }),
      counts({ slug: 'pronouns', name: 'Pronouns', total: 9 }), // hidden
    ],
    TODAY,
  );
  assert.deepEqual(
    rows.map((r) => [r.slug, r.status]),
    [
      ['articles', 'needs-work'],
      ['plurals', 'improving'],
      ['spelling', 'improving'],
      ['prepositions', 'mastered'],
    ],
  );
  assert.equal(rows[3].severity, 1, 'mastered rows are full');
  assert.equal(rows[0].count30d, 11);
});

test('tracker rows: four open rows without anything mastered; mastered fill spare rows', () => {
  const open = ['a', 'b', 'c', 'd', 'e'].map((slug, i) => counts({ slug, total: 5, last30: 5 + i }));
  assert.deepEqual(
    trackerRows(open, TODAY).map((r) => r.slug),
    ['e', 'd', 'c', 'b'],
  );
  const mostlyMastered = [
    counts({ slug: 'a', total: 5, last30: 5 }),
    counts({ slug: 'm1', total: 3, correctInLast6: 2 }),
    counts({ slug: 'm2', total: 8, correctInLast6: 2 }),
  ];
  assert.deepEqual(
    trackerRows(mostlyMastered, TODAY).map((r) => r.slug),
    ['a', 'm2', 'm1'],
  );
  assert.deepEqual(trackerRows([], TODAY), []);
});

test('tracker: severity grows fast at first and caps at 15', () => {
  assert.equal(severity(15), 1);
  assert.equal(severity(40), 1);
  assert.ok(severity(11) > 0.8 && severity(11) < 0.9);
  assert.ok(severity(1) > 0.2 && severity(1) < 0.3);
  assert.equal(severity(0), 0.08, 'never invisible');
});

const weeks = (scores: (number | null)[]): WeekScore[] =>
  scores.map((score, i) => ({ start: `2026-10-${String(5 + 7 * i).padStart(2, '0')}`, score, entries: score === null ? 0 : 1 }));

test('score trend: latest scored week, gain since the first, weeks spanned', () => {
  assert.equal(scoreTrend(weeks([null, null, null])), null);
  assert.deepEqual(scoreTrend(weeks([null, 64, null])), { score: 64, gain: null, weeks: 1 });
  assert.deepEqual(scoreTrend(weeks([null, 60, null, 66, null])), { score: 66, gain: 6, weeks: 3 });
  assert.deepEqual(scoreTrend(weeks([61, 62, 64, 63, 66, 68, 68, 72])), { score: 72, gain: 11, weeks: 8 });
  assert.deepEqual(scoreTrend(weeks([70, 65])), { score: 65, gain: -5, weeks: 2 });
});

test('score bars: scaled to the writer, at least a 25-point range', () => {
  assert.deepEqual(barHeights(weeks([null, null])), [null, null]);
  assert.deepEqual(barHeights(weeks([61, null, 72])), [0.4, null, 0.84]);
  assert.deepEqual(barHeights(weeks([70])), [0.4]);
  assert.deepEqual(barHeights(weeks([5])), [0.2], 'the floor is 0');
  const wide = barHeights(weeks([30, 90])) as number[];
  assert.equal(wide[1], 1);
  assert.ok(wide[0] > 0);
});

test('snippet: splits on the match markers', () => {
  assert.deepEqual(snippetParts('Today I \uE000cooked\uE001 rajma'), [
    { text: 'Today I ', match: false },
    { text: 'cooked', match: true },
    { text: ' rajma', match: false },
  ]);
  assert.deepEqual(snippetParts('\uE000Cooking\uE001 class … \uE000cooked\uE001'), [
    { text: 'Cooking', match: true },
    { text: ' class … ', match: false },
    { text: 'cooked', match: true },
  ]);
  assert.deepEqual(snippetParts('no matches'), [{ text: 'no matches', match: false }]);
  assert.deepEqual(snippetParts('cut \uE000off'), [{ text: 'cut ', match: false }, { text: 'off', match: false }], 'a lone start marker');
  assert.deepEqual(snippetParts(''), []);
});
