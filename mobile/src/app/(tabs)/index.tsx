import { Link, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Button, IconButton } from '@/components/buttons';
import { Card } from '@/components/card';
import { Icon } from '@/components/icon';
import { OnThisDayRow } from '@/components/on-this-day';
import { Screen } from '@/components/screen';
import { JustListenTag, MoodTag } from '@/components/tags';
import { Text } from '@/components/text';
import type { EntrySummary, Streak, WeekDayState } from '@/data/types';
import { useUserId } from '@/lib/auth';
import { formatLongDate, greeting, relativeDay, toLocalDate } from '@/lib/dates';
import { useLatestEntry, useShufflePrompt, useStreak, useTodayPrompt } from '@/lib/entries';
import { useOnThisDay } from '@/lib/journal';
import { useProfile } from '@/lib/profile';
import { plural } from '@/lib/text';
import { queueSummary } from '@/lib/upload-core';
import { retryUploadsNow, useUploadQueue } from '@/lib/upload-queue';
import { colors, em, fonts, radii } from '@/theme/tokens';

const WEEK_LABELS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

// Shown until the first load (a few hundred ms); never mistaken for real data.
const NO_STREAK: Streak = { days: 0, writtenToday: false, week: Array<WeekDayState>(7).fill('empty'), today: toLocalDate(new Date()) };

export default function TodayScreen() {
  const router = useRouter();
  const profile = useProfile();
  const streakQuery = useStreak();
  const prompt = useTodayPrompt();
  const shuffle = useShufflePrompt();
  const latest = useLatestEntry();
  const onThisDay = useOnThisDay().data;
  const queue = useUploadQueue(useUserId());
  if (!profile) return null;

  const streak = streakQuery.data ?? NO_STREAK;
  const written = streak.writtenToday;
  const entryCard = latest.data && <LatestEntryCard entry={latest.data} today={streak.today} />;

  return (
    <Screen>
      <View>
        <Text style={styles.date}>{formatLongDate(streak.today)}</Text>
        <Text style={styles.h1} accessibilityRole="header">
          {greeting(new Date().getHours())}, {profile.name}
        </Text>
      </View>

      <StreakCard streak={streak} />

      <WaitingToUpload queue={queue} />

      {/* Once tonight's entry exists, it matters more than the prompt. */}
      {written && entryCard}

      <View style={styles.prompt}>
        <Text style={styles.promptEyebrow}>{"Tonight's prompt"}</Text>
        <Text style={styles.promptText} accessibilityLiveRegion="polite" aria-live="polite">
          {prompt.data?.text ?? (prompt.isError ? 'Write about anything that’s on your mind tonight.' : ' ')}
        </Text>
        <View style={styles.row10}>
          <Button variant="white" style={{ flex: 1 }} onPress={() => router.push('/scan')}>
            <Icon name="camera" size={20} />
            <Text style={styles.buttonLabel}>{written ? 'Scan another page' : 'Scan my page'}</Text>
          </Button>
          {!written && (
            <IconButton
              icon="shuffle"
              accessibilityLabel="Shuffle prompt"
              variant="bare"
              strokeWidth={1.9}
              color="#FFFFFF"
              disabled={shuffle.isPending || !prompt.data}
              style={[styles.shuffle, shuffle.isPending && { opacity: 0.5 }]}
              onPress={() => shuffle.mutate()}
            />
          )}
        </View>
      </View>

      {!written && entryCard}
      {latest.data === null && queue.items.length === 0 && <HowItWorks />}

      {onThisDay && <OnThisDayRow entry={onThisDay} />}
    </Screen>
  );
}

function StreakCard({ streak }: { streak: Streak }) {
  const title = streak.days === 0 ? 'Start your streak' : `${streak.days}-day streak`;
  const note = streak.writtenToday
    ? 'Written today. See you tomorrow'
    : streak.days === 0
      ? 'Write tonight to begin'
      : 'Write tonight to keep it alive';
  return (
    <Card style={styles.streak} accessible accessibilityLabel={`${title}. ${note}`}>
      <View style={styles.row}>
        <View style={styles.flame}>
          <Icon name="flame" size={22} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.streakTitle}>{title}</Text>
          <Text style={styles.muted13}>{note}</Text>
        </View>
      </View>
      <View style={styles.week}>
        {streak.week.map((state, i) => (
          <View key={i} style={styles.weekDay}>
            <Text style={styles.weekLabel}>{WEEK_LABELS[i]}</Text>
            <View style={[styles.dot, DOT_STYLES[state]]} />
          </View>
        ))}
      </View>
    </Card>
  );
}

// Pages kept on this phone that haven't reached the server yet (offline, or a failed upload). They
// upload on their own; "Try now" doesn't wait for the next retry.
function WaitingToUpload({ queue: { items, progress } }: { queue: ReturnType<typeof useUploadQueue> }) {
  if (items.length === 0) return null;
  const { entries, pages, lastError } = queueSummary(items);
  const current = items.map((i) => progress[i.id]).find(Boolean);

  const title = entries === 1 ? `${plural(pages, 'page')} waiting to upload` : `${entries} entries waiting to upload`;
  let message = 'Saved on this phone. They’ll upload when you’re back online.';
  if (lastError === 'server') message = 'Saved on this phone. Jourme couldn’t upload them yet and will keep trying.';
  if (current) message = current.saved < current.total ? `Uploading page ${current.saved + 1} of ${current.total}…` : 'Finishing up…';

  return (
    <Card style={{ gap: 10 }} accessibilityLiveRegion="polite" aria-live="polite">
      <View style={styles.row}>
        <View style={styles.uploadIcon} accessible={false}>
          <Icon name="camera" size={20} color={colors.primary} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.uploadTitle}>{title}</Text>
          <Text style={styles.muted13}>{message}</Text>
        </View>
      </View>
      <Pressable
        onPress={retryUploadsNow}
        disabled={!!current}
        aria-disabled={!!current}
        accessibilityRole="button"
        hitSlop={8}
        style={[styles.row6, current && { opacity: 0.4 }]}>
        <Text style={styles.link}>{current ? 'Uploading…' : 'Try now'}</Text>
      </Pressable>
    </Card>
  );
}

// Before the first entry (design gap 3: Today for new writers).
const STEPS = [
  'Write a page in your notebook, on tonight’s prompt or anything else.',
  'Scan it. Several pages make one entry.',
  'Coach reads your handwriting and replies in about a minute.',
];

function HowItWorks() {
  return (
    <Card style={{ gap: 12 }}>
      <Text style={styles.howTitle} accessibilityRole="header">
        How Jourme works
      </Text>
      {STEPS.map((step, i) => (
        <View key={i} style={styles.step}>
          <View style={styles.stepNumber} accessible={false}>
            <Text style={styles.stepDigit}>{i + 1}</Text>
          </View>
          <Text style={styles.stepText}>{step}</Text>
        </View>
      ))}
    </Card>
  );
}

// The design's card once Coach has read the entry; before that, where Coach is.
function LatestEntryCard({ entry, today }: { entry: EntrySummary; today: string }) {
  const coached = entry.status === 'ready' && entry.transcript;
  const one = entry.pageCount === 1;
  let link = coached ? (entry.justListen ? 'Coach listened' : plural(entry.noteCount, 'note from Coach', 'notes from Coach')) : 'See your pages';
  let message = `${plural(entry.pageCount, 'page')} saved. Coach hasn’t read ${one ? 'it' : 'them'} yet.`;
  if (entry.status === 'processing') message = `Coach is reading your ${one ? 'page' : 'pages'}…`;
  if (entry.status === 'failed') {
    message = `Coach couldn’t read ${one ? 'this page' : 'these pages'}.`;
    link = 'Try again';
  }

  return (
    <Link href={{ pathname: '/entry/[id]', params: { id: entry.id } }} asChild>
      <Pressable accessibilityRole="link">
        <Card style={{ gap: 10 }}>
          <View style={styles.between}>
            <Text style={styles.muted13semi}>
              {relativeDay(entry.localDate, today)} · Entry #{entry.number}
            </Text>
            {entry.mood ? (
              <MoodTag mood={entry.mood} size="sm" />
            ) : entry.justListen ? (
              <JustListenTag />
            ) : null}
          </View>
          {coached ? (
            <Text style={styles.excerpt} numberOfLines={2}>
              {entry.transcript}
            </Text>
          ) : (
            <Text style={styles.waiting}>{message}</Text>
          )}
          <View style={styles.row6}>
            <Text style={styles.link}>{link}</Text>
            <Icon name="chevronRight" size={16} strokeWidth={2} color={colors.primary} />
          </View>
        </Card>
      </Pressable>
    </Link>
  );
}

const DOT_STYLES: Record<WeekDayState, object> = {
  done: { backgroundColor: colors.ink },
  today: { borderWidth: 2, borderStyle: 'dashed', borderColor: colors.primary, backgroundColor: colors.primarySoft },
  empty: { backgroundColor: colors.divider },
};

const styles = StyleSheet.create({
  date: { fontFamily: fonts.semibold, fontSize: 13, letterSpacing: em(13, 0.04), textTransform: 'uppercase', color: colors.muted, marginBottom: 4 },
  h1: { fontFamily: fonts.bold, fontSize: 28, lineHeight: 32, letterSpacing: em(28, -0.02) },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  row6: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  row10: { flexDirection: 'row', gap: 10 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  streak: { gap: 14 },
  flame: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.yellow, alignItems: 'center', justifyContent: 'center' },
  streakTitle: { fontFamily: fonts.bold, fontSize: 20, letterSpacing: em(20, -0.01) },
  muted13: { fontSize: 13, color: colors.muted },
  muted13semi: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
  week: { flexDirection: 'row', gap: 6 },
  weekDay: { flex: 1, alignItems: 'center', gap: 6 },
  weekLabel: { fontFamily: fonts.semibold, fontSize: 11, color: colors.muted },
  dot: { width: 28, height: 28, borderRadius: 14 },
  prompt: { backgroundColor: colors.primary, borderRadius: radii.xxl, paddingTop: 22, paddingHorizontal: 20, paddingBottom: 20, gap: 18 },
  promptEyebrow: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: em(12, 0.08), textTransform: 'uppercase', color: colors.primaryTint },
  promptText: { minHeight: 62, fontFamily: fonts.semibold, fontSize: 26, lineHeight: 31, letterSpacing: em(26, -0.015), color: '#FFFFFF' },
  buttonLabel: { fontFamily: fonts.bold, fontSize: 15 },
  shuffle: { width: 48, height: 48, borderRadius: radii.md, borderWidth: 1, borderColor: colors.primaryLine },
  waiting: { fontSize: 15, lineHeight: 21, color: colors.inkSoft },
  excerpt: { fontFamily: fonts.hand, fontSize: 22, lineHeight: 27.5, color: colors.handInk },
  link: { fontFamily: fonts.semibold, fontSize: 14, color: colors.primary },
  uploadIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  uploadTitle: { fontFamily: fonts.bold, fontSize: 17 },
  howTitle: { fontFamily: fonts.bold, fontSize: 17 },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  stepNumber: { width: 26, height: 26, borderRadius: 13, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  stepDigit: { fontFamily: fonts.bold, fontSize: 13, color: colors.primary },
  stepText: { flex: 1, fontSize: 15, lineHeight: 21, color: colors.inkSoft, paddingTop: 2 },
});
