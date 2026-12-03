// Pure rules for the Progress tab: grammar tracker statuses, which rows to show, and the score
// trend. No runtime imports, so the root `npm test` runs progress-rules.test.ts under plain Node.

import type { LocalDate, TrackerCounts, TrackerRow, TrackerStatus, WeekScore } from '@/data/types';

const DAY_MS = 86_400_000;
const daysBetween = (from: LocalDate, to: LocalDate) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

// Checked in this order; null when there's nothing to show.
//   Mastered:   3+ ever, none in the last 6 scored entries, used correctly in 2+ of them.
//   (hidden)    none in the last 30 days.
//   New:        seen once ever, in the last 14 days.
//   Needs work: 5+ in the last 30 days, or rising (more in the last 14 days than the 14 before, 2+).
//   Improving:  fewer in the last 14 days than the 14 before, or none in the last 14.
//   Needs work: otherwise (a few, and not going down).
export function trackerStatus(c: TrackerCounts, today: LocalDate): TrackerStatus | null {
  if (c.total >= 3 && c.inLast6 === 0 && c.correctInLast6 >= 2) return 'mastered';
  if (c.last30 === 0) return null;
  if (c.total === 1 && daysBetween(c.firstSeen, today) < 14) return 'new';
  if (c.last30 >= 5 || (c.last14 > c.prev14 && c.last14 >= 2)) return 'needs-work';
  if (c.last14 < c.prev14 || c.last14 === 0) return 'improving';
  return 'needs-work';
}

// Bar width for unmastered rows: grows fast for the first few, full at 15 in 30 days.
export function severity(last30: number): number {
  return Math.min(1, Math.max(0.08, Math.sqrt(last30 / 15)));
}

export const TRACKER_ROWS = 4;

const ORDER: Record<TrackerStatus, number> = { 'needs-work': 0, improving: 1, new: 2, mastered: 3 };

// The most pressing rows first, plus the biggest mastered pattern when there is one, so the
// writer sees progress too (the design shows three open rows and one mastered).
export function trackerRows(counts: TrackerCounts[], today: LocalDate): TrackerRow[] {
  const rows = counts.flatMap((c) => {
    const status = trackerStatus(c, today);
    return status ? [{ c, status }] : [];
  });
  const open = rows
    .filter((r) => r.status !== 'mastered')
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || b.c.last30 - a.c.last30 || b.c.total - a.c.total || a.c.slug.localeCompare(b.c.slug));
  const mastered = rows.filter((r) => r.status === 'mastered').sort((a, b) => b.c.total - a.c.total || a.c.slug.localeCompare(b.c.slug));
  const picked = [...open.slice(0, mastered.length > 0 ? TRACKER_ROWS - 1 : TRACKER_ROWS), ...mastered].slice(0, TRACKER_ROWS);
  return picked.map(({ c, status }) => ({
    slug: c.slug,
    name: c.name,
    status,
    count30d: c.last30,
    severity: status === 'mastered' ? 1 : severity(c.last30),
  }));
}

export type ScoreTrend = {
  score: number; // the latest week with a score
  gain: number | null; // since the first week with a score; null with only one such week
  weeks: number; // from that first week to the latest, both included
};

// null when no week has a score.
export function scoreTrend(weeks: WeekScore[]): ScoreTrend | null {
  const scored = weeks.flatMap((w, i) => (w.score === null ? [] : [{ score: w.score, i }]));
  if (scored.length === 0) return null;
  const first = scored[0];
  const last = scored[scored.length - 1];
  return { score: last.score, gain: scored.length > 1 ? last.score - first.score : null, weeks: last.i - first.i + 1 };
}

// Bar heights (0..1) for the weekly scores, scaled to the writer's own range but never zoomed in
// so far that a point or two looks like a leap. null for weeks without a score.
export function barHeights(weeks: WeekScore[]): (number | null)[] {
  const values = weeks.flatMap((w) => (w.score === null ? [] : [w.score]));
  if (values.length === 0) return weeks.map(() => null);
  const lo = Math.max(0, Math.min(...values) - 10);
  const hi = Math.max(Math.max(...values), lo + 25);
  return weeks.map((w) => (w.score === null ? null : (w.score - lo) / (hi - lo)));
}
