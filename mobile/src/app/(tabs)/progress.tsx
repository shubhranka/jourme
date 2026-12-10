import { ActivityIndicator, StyleSheet, View } from 'react-native';

import { Button } from '@/components/buttons';
import { Card } from '@/components/card';
import { FieldError } from '@/components/form';
import { Screen } from '@/components/screen';
import { Text } from '@/components/text';
import type { CrutchWord, TrackerRow, TrackerStatus, WeekScore } from '@/data/types';
import { useProgress } from '@/lib/progress';
import { barHeights, scoreTrend, trackerRows } from '@/lib/progress-rules';
import { colors, em, fonts } from '@/theme/tokens';

const BAR_MAX = 80;
const BAR_MIN = 6;

const STATUS: Record<TrackerStatus, { label: string; color: string }> = {
  'needs-work': { label: 'Needs work', color: colors.trackerBad },
  improving: { label: 'Improving', color: colors.trackerMid },
  new: { label: 'New', color: colors.trackerMid },
  mastered: { label: 'Mastered', color: colors.trackerGood },
};

// The Sunday review card is hidden until that feature ships.
export default function ProgressScreen() {
  const query = useProgress();
  const progress = query.data;

  return (
    <Screen gap={14}>
      <Text style={styles.h1} accessibilityRole="header">
        Your English
      </Text>

      {progress ? (
        <>
          <ScoreCard weeks={progress.weeks} />
          <TrackerCard rows={trackerRows(progress.tracker, progress.today)} anyScored={progress.scored > 0} />
          <VaultCard words={progress.crutchWords} anyScored={progress.scored > 0} />
        </>
      ) : query.isError ? (
        <View style={{ gap: 12 }}>
          <FieldError>Couldn’t load your progress. Check your connection and try again.</FieldError>
          <Button onPress={() => query.refetch()}>Try again</Button>
        </View>
      ) : (
        <ActivityIndicator color={colors.primary} accessibilityLabel="Loading your progress" />
      )}
    </Screen>
  );
}

function ScoreCard({ weeks }: { weeks: WeekScore[] }) {
  const trend = scoreTrend(weeks);
  const heights = barHeights(weeks);
  let latest = -1;
  heights.forEach((h, i) => h !== null && (latest = i));

  let note = 'Shows up once Coach reads an entry';
  let rising = false;
  if (trend) {
    if (trend.gain === null) note = 'Keep writing to see your trend';
    else if (trend.gain === 0) note = `Steady over ${trend.weeks} weeks`;
    else {
      rising = trend.gain > 0;
      note = `${rising ? '+' : '−'}${Math.abs(trend.gain)} in ${trend.weeks} weeks`;
    }
  }

  return (
    <Card style={styles.scoreCard}>
      <View style={{ flexShrink: 1, gap: 2 }}>
        <Text style={styles.label}>Native-like score</Text>
        <Text style={styles.score}>
          {trend ? trend.score : <Text style={styles.noScore}>–</Text>}
          <Text style={styles.outOf}>/100</Text>
        </Text>
        <Text style={[styles.gain, !rising && { color: colors.muted }]}>{note}</Text>
      </View>
      <View
        style={styles.bars}
        accessibilityRole="image"
        accessibilityLabel={`Weekly scores for the last ${weeks.length} weeks, oldest first: ${weeks.map((w) => w.score ?? 'none').join(', ')}`}>
        {heights.map((h, i) => (
          <View
            key={weeks[i].start}
            style={[
              styles.bar,
              h === null
                ? styles.emptyBar
                : {
                    height: Math.round(BAR_MIN + (BAR_MAX - BAR_MIN) * h),
                    backgroundColor: i === latest ? colors.primary : colors.primaryBar,
                  },
            ]}
          />
        ))}
      </View>
    </Card>
  );
}

function TrackerCard({ rows, anyScored }: { rows: TrackerRow[]; anyScored: boolean }) {
  return (
    <Card style={{ gap: 12 }}>
      <View style={styles.between}>
        <Text style={styles.h2}>Grammar tracker</Text>
        <Text style={styles.label}>Last 30 days</Text>
      </View>
      {rows.length > 0 ? (
        rows.map((row) => <TrackerItem key={row.slug} row={row} />)
      ) : (
        <Text style={styles.empty}>
          {anyScored ? 'No grammar notes from Coach in the last 30 days.' : 'Coach tracks your grammar here once it reads your entries.'}
        </Text>
      )}
    </Card>
  );
}

function TrackerItem({ row }: { row: TrackerRow }) {
  const status = STATUS[row.status];
  const mastered = row.status === 'mastered';
  return (
    <View style={[{ gap: 6 }, mastered && { opacity: 0.55 }]}>
      <View style={styles.between}>
        <Text style={styles.trackerName}>{row.name}</Text>
        <Text style={styles.trackerStatus}>{mastered ? status.label : `${status.label} · ${row.count30d}×`}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(row.severity * 100)}%`, backgroundColor: status.color }]} />
      </View>
    </View>
  );
}

function VaultCard({ words, anyScored }: { words: CrutchWord[]; anyScored: boolean }) {
  return (
    <Card style={{ gap: 10 }}>
      <Text style={styles.h2}>Vocabulary vault</Text>
      {words.length > 0 ? (
        words.map((c) => (
          <View key={c.word} style={styles.crutch}>
            <Text style={styles.crutchWord}>{c.word}</Text>
            <Text style={styles.crutchCount}>{c.count}×</Text>
            <Text style={styles.crutchAlts}>{c.alternatives.join(' · ')}</Text>
          </View>
        ))
      ) : (
        <Text style={styles.empty}>
          {anyScored ? 'No overused words in the last 30 days.' : 'Words you lean on show up here, with fresher ones to try.'}
        </Text>
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: em(28, -0.02) },
  h2: { fontFamily: fonts.bold, fontSize: 16 },
  label: { fontFamily: fonts.semibold, fontSize: 12, color: colors.muted },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  empty: { fontSize: 14, lineHeight: 20, color: colors.muted },

  scoreCard: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 16 },
  score: { fontFamily: fonts.extrabold, fontSize: 44, lineHeight: 46, letterSpacing: em(44, -0.03) },
  outOf: { fontFamily: fonts.semibold, fontSize: 16, letterSpacing: 0, color: colors.muted },
  // An em dash in the 44pt extra-bold face is a heavy bar; a light grey en dash reads as "no score yet".
  noScore: { fontFamily: fonts.medium, color: colors.dashed },
  gain: { fontFamily: fonts.bold, fontSize: 13, color: colors.success },
  bars: { flexDirection: 'row', alignItems: 'flex-end', gap: 6, height: BAR_MAX },
  bar: { width: 12, borderRadius: 4 },
  emptyBar: { height: 4, backgroundColor: colors.divider },

  trackerName: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 14 },
  trackerStatus: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted },
  track: { height: 6, borderRadius: 3, backgroundColor: colors.divider, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },

  crutch: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  crutchWord: {
    minWidth: 64,
    fontFamily: fonts.bold,
    fontSize: 14,
    textDecorationLine: 'line-through',
    textDecorationColor: colors.strike,
  },
  crutchCount: { minWidth: 28, fontFamily: fonts.semibold, fontSize: 12, color: colors.muted },
  crutchAlts: { flex: 1, fontFamily: fonts.semibold, fontSize: 14, color: colors.vocabText },
});
