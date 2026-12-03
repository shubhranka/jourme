import { Link } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Text } from '@/components/text';
import type { OnThisDay } from '@/data/types';
import { formatShortDate, parseLocalDate } from '@/lib/dates';
import { MOODS } from '@/theme/moods';
import { colors, em, fonts, radii } from '@/theme/tokens';

// Journal: the design's navy card, with the page excerpt and then-vs-now moods.
export function OnThisDayCard({ entry }: { entry: OnThisDay }) {
  const then = entry.mood ? MOODS[entry.mood].label : null;
  const now = entry.todayMood ? MOODS[entry.todayMood].label : null;
  return (
    <Link href={{ pathname: '/entry/[id]', params: { id: entry.id } }} asChild>
      <Pressable style={styles.card} accessibilityRole="link">
        <Text style={styles.eyebrow}>On this day · {formatShortDate(entry.localDate)}</Text>
        <Text style={styles.excerpt} numberOfLines={4}>
          {entry.excerpt}
        </Text>
        {then && <Text style={styles.moods}>{now ? `${then} then — ${now} today` : `${then} then`}</Text>}
      </Pressable>
    </Link>
  );
}

// Today: a quieter one-line row.
export function OnThisDayRow({ entry }: { entry: OnThisDay }) {
  return (
    <Link href={{ pathname: '/entry/[id]', params: { id: entry.id } }} asChild>
      <Pressable style={styles.row} accessibilityRole="link">
        <Icon name="history" size={22} strokeWidth={1.8} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.rowEyebrow}>On this day, {parseLocalDate(entry.localDate).getFullYear()}</Text>
          <Text style={styles.rowQuote} numberOfLines={1}>
            “{entry.excerpt.trim()}”
          </Text>
        </View>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.navy, borderRadius: radii.xl, padding: 16, gap: 8 },
  eyebrow: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: em(12, 0.06), textTransform: 'uppercase', color: colors.primaryBar },
  excerpt: { fontFamily: fonts.hand, fontSize: 23, lineHeight: 29, color: '#FFFFFF' },
  moods: { fontFamily: fonts.semibold, fontSize: 13, color: colors.yellow },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.dashed,
    borderRadius: radii.xl,
    paddingVertical: 14,
    paddingHorizontal: 16,
  },
  rowEyebrow: { fontFamily: fonts.bold, fontSize: 12, letterSpacing: em(12, 0.06), textTransform: 'uppercase', color: colors.muted },
  rowQuote: { fontFamily: fonts.medium, fontSize: 15 },
});
