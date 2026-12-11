import { Link, useRouter } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, Text as RNText, StyleSheet, TextInput, View } from 'react-native';

import { Button, IconButton } from '@/components/buttons';
import { Card } from '@/components/card';
import { FieldError } from '@/components/form';
import { Icon } from '@/components/icon';
import { OnThisDayCard } from '@/components/on-this-day';
import { Screen } from '@/components/screen';
import { JustListenTag, MoodTag } from '@/components/tags';
import { Text } from '@/components/text';
import type { CalendarEntry, LocalDate, Mood } from '@/data/types';
import { formatLongDate, formatMonth, formatShortDate, monthGrid, parseLocalDate, toLocalDate } from '@/lib/dates';
import { useProfileStats, useStreak } from '@/lib/entries';
import { MIN_SEARCH_CHARS, useDebounced, useMonthEntries, useOnThisDay, useSearchEntries } from '@/lib/journal';
import { plural } from '@/lib/text';
import { MOOD_ORDER, MOODS } from '@/theme/moods';
import { colors, em, fonts, radii } from '@/theme/tokens';

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

export default function JournalScreen() {
  const stats = useProfileStats().data;
  const pageCount = stats?.pageCount ?? 0;
  // The journal day (4 AM rollover) from the server; the device date until it loads.
  const today = useStreak().data?.today ?? toLocalDate(new Date());
  const [query, setQuery] = useState('');
  const trimmed = query.trim();

  return (
    <Screen gap={14}>
      <Text style={styles.h1} accessibilityRole="header">
        Journal
      </Text>

      <View style={styles.search}>
        <Icon name="search" size={20} color={colors.muted} />
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={pageCount > 0 ? `Search ${plural(pageCount, 'handwritten page')}` : 'Search your handwritten pages'}
          placeholderTextColor={colors.muted}
          accessibilityLabel="Search your notebook"
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          style={styles.searchInput}
        />
        {query.length > 0 && (
          <IconButton
            icon="close"
            variant="bare"
            iconSize={18}
            color={colors.muted}
            accessibilityLabel="Clear search"
            style={styles.clear}
            onPress={() => setQuery('')}
          />
        )}
      </View>

      {trimmed ? <SearchResultsList query={trimmed} /> : <Browse today={today} isNew={stats?.entryCount === 0} />}
    </Screen>
  );
}

function SearchResultsList({ query }: { query: string }) {
  const debounced = useDebounced(query, 250);
  const search = useSearchEntries(debounced);
  const data = search.data;
  const stale = search.isPlaceholderData || debounced !== query;

  let status: string;
  if (query.length < MIN_SEARCH_CHARS) status = 'Keep typing to search your pages.';
  else if (search.isError) status = '';
  else if (!data || stale) status = 'Searching…';
  else if (data.total === 0) status = `No pages mention “${debounced}”.`;
  else if (data.total > data.results.length) status = `${data.total} entries · showing the latest ${data.results.length}`;
  else status = plural(data.total, 'entry', 'entries');

  return (
    <View style={{ gap: 10 }}>
      {search.isError && !stale ? (
        <FieldError>Couldn’t search just now. Check your connection and try again.</FieldError>
      ) : (
        <Text style={styles.status} accessibilityLiveRegion="polite" aria-live="polite">
          {status}
        </Text>
      )}
      {query.length >= MIN_SEARCH_CHARS &&
        data?.results.map((r) => (
          <EntryCard
            key={r.id}
            id={r.id}
            title={`${formatShortDate(r.localDate)} · Entry #${r.number}`}
            mood={r.mood}
            justListen={r.justListen}
            dim={stale}>
            <Text style={styles.excerpt} numberOfLines={4}>
              {r.snippet.map((part, i) =>
                part.match ? (
                  <RNText key={i} style={styles.match}>
                    {part.text}
                  </RNText>
                ) : (
                  part.text
                ),
              )}
            </Text>
          </EntryCard>
        ))}
    </View>
  );
}

// The month calendar, the month's moods and On this day. Before the first entry, a line about
// what will show up here instead of the moods (design gap 3).
function Browse({ today, isNew }: { today: LocalDate; isNew: boolean }) {
  const router = useRouter();
  const [offset, setOffset] = useState(0); // months before today's
  const [selected, setSelected] = useState<LocalDate | null>(null);
  const t = parseLocalDate(today);
  const first = new Date(t.getFullYear(), t.getMonth() + offset, 1);
  const year = first.getFullYear();
  const month = first.getMonth();
  const monthName = formatMonth(year, month);
  const monthQuery = useMonthEntries(toLocalDate(first));
  const onThisDay = useOnThisDay().data;
  const entries = monthQuery.data;

  const byDate = useMemo(() => {
    const map = new Map<LocalDate, CalendarEntry[]>();
    for (const e of entries ?? []) map.set(e.localDate, [...(map.get(e.localDate) ?? []), e]);
    return map;
  }, [entries]);

  const cells = monthGrid(year, month).map((day) => {
    if (day === null) return null;
    const date = toLocalDate(new Date(year, month, day));
    const list = byDate.get(date) ?? [];
    // Several entries in a day: the latest mood Coach read.
    const mood = list.reduce<Mood | null>((m, e) => e.mood ?? m, null);
    return { day, date, list, mood, future: date > today, isToday: date === today };
  });
  const weeks = Array.from({ length: Math.ceil(cells.length / 7) }, (_, w) => {
    const week = cells.slice(w * 7, w * 7 + 7);
    return [...week, ...Array<null>(7 - week.length).fill(null)];
  });
  const counts = Object.fromEntries(MOOD_ORDER.map((m) => [m, cells.filter((c) => c?.mood === m).length])) as Record<Mood, number>;
  const selectedEntries = selected ? (byDate.get(selected) ?? []) : [];

  const shift = (delta: number) => {
    setOffset((o) => o + delta);
    setSelected(null);
  };
  const openDay = (date: LocalDate, list: CalendarEntry[]) => {
    if (list.length === 1) router.push({ pathname: '/entry/[id]', params: { id: list[0].id } });
    else if (list.length > 1) setSelected((s) => (s === date ? null : date));
  };

  return (
    <>
      <Card style={styles.calendar}>
        <View style={styles.calendarHeader}>
          <IconButton icon="chevronLeft" variant="bare" accessibilityLabel="Previous month" onPress={() => shift(-1)} />
          <Text style={styles.h2} accessibilityRole="header">
            {monthName}
          </Text>
          <IconButton
            icon="chevronRight"
            variant="bare"
            accessibilityLabel="Next month"
            disabled={offset === 0}
            style={offset === 0 && { opacity: 0.3 }}
            onPress={() => shift(1)}
          />
        </View>
        <View style={styles.week}>
          {WEEKDAYS.map((w, i) => (
            <Text key={i} style={[styles.cell, styles.weekday]}>
              {w}
            </Text>
          ))}
        </View>
        {weeks.map((week, w) => (
          <View key={w} style={styles.week}>
            {week.map((c, i) => {
              if (c === null) return <View key={i} style={styles.cell} />;
              const written = c.list.length > 0;
              const state = c.mood ? MOODS[c.mood].label : written ? 'written' : c.future ? 'upcoming' : 'no entry';
              return (
                <Pressable
                  key={i}
                  disabled={!written}
                  onPress={() => openDay(c.date, c.list)}
                  accessibilityRole={written ? 'button' : undefined}
                  aria-selected={selected === c.date}
                  accessibilityLabel={`${c.day} ${monthName}: ${state}${c.list.length > 1 ? `, ${c.list.length} entries` : ''}`}
                  style={({ pressed }) => [
                    styles.cell,
                    styles.day,
                    c.mood
                      ? { backgroundColor: MOODS[c.mood].color }
                      : written
                        ? styles.written
                        : !c.future && entries && styles.noEntry,
                    pressed && { opacity: 0.7 },
                  ]}>
                  {(c.isToday || selected === c.date) && (
                    <View style={[styles.ring, selected === c.date && { borderColor: colors.primary }]} />
                  )}
                  <Text style={[styles.dayText, c.future && { color: colors.faint }, !written && !c.future && { color: colors.muted }]}>
                    {c.day}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ))}
        {monthQuery.isError && (
          <View style={{ gap: 8, marginTop: 6 }}>
            <FieldError>Couldn’t load this month. Check your connection and try again.</FieldError>
            <Button onPress={() => monthQuery.refetch()}>Try again</Button>
          </View>
        )}
      </Card>

      {selected && selectedEntries.length > 1 && (
        <View style={{ gap: 10 }}>
          <Text style={styles.h2} accessibilityRole="header">
            {formatLongDate(selected)} · {plural(selectedEntries.length, 'entry', 'entries')}
          </Text>
          {selectedEntries.map((e) => (
            <EntryCard key={e.id} id={e.id} title={`Entry #${e.number}`} mood={e.mood} justListen={e.justListen}>
              {e.excerpt ? (
                <Text style={styles.excerpt} numberOfLines={2}>
                  {e.excerpt}
                </Text>
              ) : (
                <Text style={styles.waiting}>{waitingText(e)}</Text>
              )}
            </EntryCard>
          ))}
        </View>
      )}

      {isNew ? (
        <Text style={styles.status}>
          Every page you scan lands here. Days take the colour of your mood, and search finds any word you wrote.
        </Text>
      ) : (
        <View style={styles.summary}>
          {MOOD_ORDER.map((m) => (
            <View key={m} style={styles.summaryCard} accessibilityLabel={`${MOODS[m].label}: ${plural(counts[m], 'day')}`}>
              <View style={[styles.summaryDot, { backgroundColor: MOODS[m].color }]} />
              <Text style={styles.summaryCount}>{counts[m]}</Text>
              <Text style={styles.summaryName}>{MOODS[m].label}</Text>
            </View>
          ))}
        </View>
      )}

      {onThisDay && <OnThisDayCard entry={onThisDay} />}
    </>
  );
}

function waitingText(e: CalendarEntry): string {
  if (e.status === 'processing') return 'Coach is reading it…';
  if (e.status === 'failed') return 'Coach couldn’t read it.';
  return 'Coach hasn’t read it yet.';
}

function EntryCard({
  id,
  title,
  mood,
  justListen,
  dim = false,
  children,
}: {
  id: string;
  title: string;
  mood: Mood | null;
  justListen: boolean;
  dim?: boolean;
  children: ReactNode;
}) {
  return (
    <Link href={{ pathname: '/entry/[id]', params: { id } }} asChild>
      <Pressable accessibilityRole="link" style={({ pressed }) => [dim && { opacity: 0.5 }, pressed && { opacity: 0.75 }]}>
        <Card style={{ gap: 8 }}>
          <View style={styles.between}>
            <Text style={styles.cardTitle}>{title}</Text>
            {mood ? <MoodTag mood={mood} size="sm" /> : justListen ? <JustListenTag /> : null}
          </View>
          {children}
        </Card>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  h1: { fontFamily: fonts.bold, fontSize: 28, letterSpacing: em(28, -0.02) },
  h2: { fontFamily: fonts.bold, fontSize: 16 },
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },

  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    height: 48,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderStrong,
    borderRadius: radii.md,
  },
  searchInput: { flex: 1, minWidth: 0, height: '100%', fontFamily: fonts.regular, fontSize: 15, color: colors.ink },
  clear: { width: 36, height: 36, marginRight: -8 },

  status: { fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
  cardTitle: { flexShrink: 1, fontFamily: fonts.semibold, fontSize: 13, color: colors.muted },
  excerpt: { fontFamily: fonts.hand, fontSize: 22, lineHeight: 27.5, color: colors.handInk },
  // A highlighter stroke over the matched words.
  match: { backgroundColor: colors.yellow },
  waiting: { fontSize: 15, lineHeight: 21, color: colors.inkSoft },

  calendar: { paddingTop: 14, paddingHorizontal: 14, paddingBottom: 16, gap: 6 },
  calendarHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  week: { flexDirection: 'row', gap: 6 },
  cell: { flex: 1, textAlign: 'center' },
  weekday: { fontFamily: fonts.bold, fontSize: 11, color: colors.muted },
  day: { height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  noEntry: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: colors.dashed },
  // Saved, but Coach hasn't read a mood yet.
  written: { backgroundColor: colors.divider },
  dayText: { fontFamily: fonts.bold, fontSize: 13 },
  // Ink ring 2pt outside the day, with a white gap, like the design's double box-shadow.
  ring: { position: 'absolute', top: -4, bottom: -4, left: -4, right: -4, borderRadius: 22, borderWidth: 2, borderColor: colors.ink },

  summary: { flexDirection: 'row', gap: 8 },
  summaryCard: {
    flex: 1,
    alignItems: 'center',
    gap: 4,
    paddingVertical: 10,
    paddingHorizontal: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radii.md,
  },
  summaryDot: { width: 14, height: 14, borderRadius: 7 },
  summaryCount: { fontFamily: fonts.extrabold, fontSize: 16 },
  summaryName: { fontFamily: fonts.semibold, fontSize: 11, color: colors.muted },
});
